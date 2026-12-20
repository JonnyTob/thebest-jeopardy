import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { brandingSchema, createJoinSchema, hostCommandSchema, serverSettingsSchema, settingsSchema, startupRulesSchema, type Branding, type ClientEvents, type ServerEvents, type Settings, type ServerSettings, type StartupRules } from '../shared/protocol.js';
import { GameEngine, GameError } from './engine.js';
import { playerSnapshotFactory } from './playerSnapshot.js';
import { ArchiveConflictError, ArchiveQuizSettingsStorage, ArchiveQuizStorage, QuizLibrary, type QuizStorage } from './storage.js';
import type { QuizSettingsStorage } from './settings.js';
import { renderBrandingHtml } from './branding.js';
import { probeMediaDuration, probeMediaDurations } from './mediaDurations.js';
import { editorRoutes } from './editor.js';

interface SocketData {
  host: boolean;
  playerId?: string;
}
interface AppOptions {
  storage: QuizStorage;
  passcode: string;
  quizMediaRoot?: string;
  production?: boolean;
  serveClient?: boolean;
  joinOrigin?: string;
  gameSetup?: Partial<Settings>;
  settingsStorage?: QuizSettingsStorage;
  serverSettings?: Partial<ServerSettings>;
  saveShowMissingAnswerGroup?: (enabled: boolean) => void;
  saveStartupQuizId?: (quizId: number) => void;
  branding?: Branding;
  startupRules?: StartupRules;
}

export async function createApp(options: AppOptions) {
  const branding = brandingSchema.parse(options.branding ?? {});
  let joinOrigin: string | undefined;
  if (options.joinOrigin !== undefined) {
    let parsed: URL;
    try { parsed = new URL(options.joinOrigin); }
    catch { throw new Error('JOIN_ORIGIN must be an HTTP(S) origin, for example http://192.168.1.42:3000.'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password
      || parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new Error('JOIN_ORIGIN must be an HTTP(S) origin without credentials, path, query or fragment.');
    }
    joinOrigin = parsed.origin;
  }
  const quiz = await options.storage.load();
  let settingsStorage = options.settingsStorage;
  let activeStorage = options.storage;
  const library = options.storage instanceof ArchiveQuizStorage ? new QuizLibrary(path.dirname(path.dirname(options.storage.file))) : null;
  const serverSettings = serverSettingsSchema.parse(options.serverSettings ?? {});
  const joinSchema = createJoinSchema(serverSettings.maxPlayerNameLength);
  const bundledMediaRoot = path.resolve(options.production ? 'dist/client/media' : 'src/public/media');
  const sharedMediaRoot = path.resolve('shared-media');
  const sharedPrefix = '/media/shared/';
  const mediaDurations = await probeMediaDurations(quiz,
    options.quizMediaRoot ?? bundledMediaRoot,
    options.quizMediaRoot ? '/media/quiz/' : '/media/');
  const probeSound = (sound: string | null) => sound?.startsWith(sharedPrefix)
    ? probeMediaDuration(sound, sharedMediaRoot, sharedPrefix)
    : probeMediaDuration(sound, bundledMediaRoot);
  const audioCueDurationSeconds = await probeSound(serverSettings.audioCueSound);
  const tracks = [serverSettings.podiumFanfare, serverSettings.podiumWinnerFanfare].filter(sound => sound !== null);
  const podiumDurations = Object.fromEntries(await Promise.all(tracks.map(async sound =>
    [sound, await probeSound(sound) ?? 0] as const)));
  const engine = new GameEngine(quiz, undefined, serverSettings, mediaDurations,
    options.startupRules && startupRulesSchema.parse(options.startupRules), audioCueDurationSeconds ?? 0, podiumDurations);
  engine.settings = settingsSchema.parse({
    ...engine.settings,
    ...options.gameSetup,
    ...settingsStorage?.load(quiz.id),
  });
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); next(); });
  if (library && options.storage instanceof ArchiveQuizStorage) {
    const editorFailures = new Map<string, { count: number; since: number }>();
    const actions = {
      list: () => library.list(),
      create: (title: string) => library.create(title),
      delete: (id: number, revision: string) => {
        if (id === engine.quiz.id) throw new GameError('The loaded quiz cannot be deleted. Load another quiz first.');
        if (id === (options.storage as ArchiveQuizStorage).quizId) throw new GameError('The startup quiz cannot be deleted. Change startupQuizId and restart first.');
        library.delete(id, revision);
      },
      globalSettings: () => settingsSchema.parse({ ...new GameEngine(engine.quiz).settings, ...options.gameSetup, title: engine.quiz.title }),
      load: async (id: number, revision: number) => {
        if (engine.snapshot().phase !== 'LOBBY' || engine.revision !== revision) throw new GameError('The game changed. Load quizzes only in the lobby.');
        const target = library.storage(id);
        const archiveRevision = target.readArchive().revision;
        const updatedQuiz = await target.load();
        if (!updatedQuiz.questions.length) throw new GameError('Add and enable at least one question before loading this quiz.');
        const root = await realpath(target.mediaRoot);
        for (const media of [updatedQuiz.coverImage, ...updatedQuiz.questions.map((question) => question.media)]) {
          if (!media?.startsWith('/media/quiz/')) continue;
          const file = await realpath(path.resolve(root, media.slice('/media/quiz/'.length)));
          const relative = path.relative(root, file);
          if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new GameError('A quiz media file is outside the quiz folder.');
        }
        const targetSettings = new ArchiveQuizSettingsStorage(target);
        const settings = settingsSchema.parse({ ...new GameEngine(updatedQuiz).settings, title: updatedQuiz.title,
          ...options.gameSetup, ...targetSettings.load(id) });
        const durations = await probeMediaDurations(updatedQuiz, root, '/media/quiz/');
        if (target.readArchive().revision !== archiveRevision) throw new GameError('The quiz changed while loading. Try again.');
        options.saveStartupQuizId?.(id);
        engine.loadLobbyQuiz(updatedQuiz, settings, durations, revision);
        activeStorage = target;
        settingsStorage = targetSettings;
        broadcast();
      },
    };
    app.use('/api/editor', (req, res, next) => {
      const selected = req.query.quizId;
      if (selected !== undefined && (typeof selected !== 'string' || !/^[1-9]\d*$/.test(selected) || !Number.isSafeInteger(Number(selected)))) {
        res.status(400).json({ error: 'Invalid quiz ID.' }); return;
      }
      const id = selected === undefined ? (activeStorage as ArchiveQuizStorage).quizId : Number(selected);
      editorRoutes(library.storage(id), () => engine.quiz, options.passcode, serverSettings.requireAdminPasscode, actions, editorFailures)(req, res, next);
    });
  }
  {
    const serveMedia = (getRoot: (req: express.Request) => string | null): express.RequestHandler => async (req, res, next) => {
      try {
        const requestedRoot = getRoot(req);
        if (!requestedRoot) { res.sendStatus(404); return; }
        const mediaRoot = await realpath(requestedRoot);
        const file = await realpath(path.resolve(mediaRoot, '.' + decodeURIComponent(req.path)));
        const relative = path.relative(mediaRoot, file);
        if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
          res.sendStatus(404); return;
        }
        express.static(mediaRoot, { dotfiles: 'deny', fallthrough: false, etag: false, lastModified: false,
          setHeaders: (response) => response.setHeader('Cache-Control', 'no-store') })(req, res, next);
      } catch { res.sendStatus(404); }
    };
    app.use(sharedPrefix, serveMedia(() => sharedMediaRoot));
    if (options.quizMediaRoot) {
      const initialMediaRoot = await realpath(options.quizMediaRoot);
      app.use('/media/quiz', serveMedia(() => activeStorage instanceof ArchiveQuizStorage ? activeStorage.mediaRoot : initialMediaRoot));
      if (library) app.use('/media/archive/:id', serveMedia((req) => /^[1-9]\d*$/.test(req.params.id) && Number.isSafeInteger(Number(req.params.id))
        ? library.storage(Number(req.params.id)).mediaRoot : null));
    }
  }
  const httpServer = createServer(app);
  let selectedJoinUrl: string | null = null;
  function joinUrls(): string[] {
    if (joinOrigin) return [`${joinOrigin}/play`];
    const address = httpServer.address();
    const port = address && typeof address !== 'string' ? address.port : 3000;
    return [...new Set(Object.values(networkInterfaces()).flatMap((entries) =>
      (entries ?? []).filter((entry) => entry.family === 'IPv4' && !entry.internal).map((entry) => `http://${entry.address}:${port}/play`)))];
  }
  function currentJoinUrl() { return selectedJoinUrl ?? joinUrls()[0] ?? null; }
  const io = new Server<ClientEvents, ServerEvents, Record<string, never>, SocketData>(httpServer, {
    maxHttpBufferSize: 16384,
  });
  const tokens = new Map<string, string>();
  const failedHosts = new Map<string, { count: number; since: number }>();
  const passcode = Buffer.from(options.passcode);

  io.use((socket, next) => {
    const auth = socket.handshake.auth;
    socket.data.host = false;
    if (auth.role === 'host') {
      if (!serverSettings.requireAdminPasscode) {
        socket.data.host = true;
        return next();
      }
      const address = socket.handshake.address;
      const now = Date.now();
      let failures = failedHosts.get(address);
      if (failures && now - failures.since >= 60000) {
        failedHosts.delete(address);
        failures = undefined;
      }
      if (failures && failures.count >= 5) {
        return next(new Error('Too many host login attempts. Wait one minute.'));
      }
      const supplied = Buffer.from(typeof auth.passcode === 'string' ? auth.passcode : '');
      if (supplied.length !== passcode.length || !timingSafeEqual(supplied, passcode)) {
        failedHosts.set(address, { count: (failures?.count ?? 0) + 1, since: failures?.since ?? now });
        return next(new Error('Incorrect host passcode.'));
      }
      failedHosts.delete(address);
      socket.data.host = true;
    } else if (auth.role === 'player' && typeof auth.token === 'string') {
      const playerId = tokens.get(auth.token);
      if (playerId && engine.players.has(playerId)) socket.data.playerId = playerId;
    }
    next();
  });

  function broadcast(includePlayers = true, onlyPlayerId?: string) {
    const publicState = engine.snapshot();
    const privateState = engine.snapshot(true);
    const forPlayer = includePlayers ? playerSnapshotFactory(publicState, privateState) : null;
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.host) socket.emit('session:snapshot', privateState);
      else if (socket.handshake.auth.role === 'player') {
        if (forPlayer && (!onlyPlayerId || socket.data.playerId === onlyPlayerId)) socket.emit('session:snapshot', forPlayer(socket.data.playerId));
      } else socket.emit('session:snapshot', publicState);
    }
  }

  function errorMessage(error: unknown): string {
    if (error instanceof GameError) return error.message;
    console.error('Unexpected game command failure:', error);
    return 'An unexpected server error occurred. Check the server console.';
  }

  io.on('connection', (socket) => {
    if (socket.data.host && socket.handshake.auth.simulation === true) void socket.join('simulation-hosts');
    if (socket.data.playerId) engine.setConnected(socket.data.playerId, true);
    socket.emit('player:identity', { playerId: socket.data.playerId ?? null });
    socket.emit('session:joinUrl', currentJoinUrl());
    broadcast();

    socket.on('host:selectJoinUrl', (url, ack) => {
      if (typeof ack !== 'function') return;
      if (!socket.data.host) return ack({ ok: false, error: 'Host authorization required.' });
      const origin = socket.handshake.headers.origin;
      let browserUrl: string | null = null;
      try {
        if (origin) {
          const parsed = new URL(origin);
          if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin === origin) browserUrl = `${origin}/play`;
        }
      } catch { /* Ignore malformed browser origins. */ }
      if (typeof url !== 'string' || (!joinUrls().includes(url) && url !== browserUrl)) {
        return ack({ ok: false, error: 'Choose an available join address.' });
      }
      selectedJoinUrl = url;
      io.emit('session:joinUrl', url);
      ack({ ok: true, data: undefined });
    });

    socket.on('player:join', (input, ack) => {
      if (typeof ack !== 'function') {
        socket.emit('session:error', 'Join requests require an acknowledgement.');
        return;
      }
      const parsed = joinSchema.safeParse(input);
      if (!parsed.success) return ack({ ok: false,
        error: `Choose a nickname (1-${serverSettings.maxPlayerNameLength} characters) and an available avatar.` });
      if (socket.handshake.auth.role !== 'player' || socket.data.playerId) {
        return ack({ ok: false, error: 'This connection cannot join as a new player.' });
      }
      try {
        const player = engine.join(parsed.data);
        const token = randomBytes(32).toString('hex');
        tokens.set(token, player.id);
        socket.data.playerId = player.id;
        ack({ ok: true, data: { token, playerId: player.id } });
        socket.emit('player:identity', { playerId: player.id });
        broadcast();
      } catch (error) {
        ack({ ok: false, error: errorMessage(error) });
      }
    });

    socket.on('player:buzz', (ack) => {
      if (typeof ack !== 'function') {
        socket.emit('session:error', 'Buzz requests require an acknowledgement.');
        return;
      }
      try {
        if (!socket.data.playerId) throw new GameError('Join the game before buzzing.');
        engine.buzz(socket.data.playerId);
        ack({ ok: true, data: undefined });
        broadcast();
      } catch (error) {
        ack({ ok: false, error: errorMessage(error) });
      }
    });

    socket.on('player:submitAnswer', (request, ack) => {
      if (typeof ack !== 'function') {
        socket.emit('session:error', 'Answer submissions require an acknowledgement.');
        return;
      }
      if (!request || typeof request.answer !== 'string' || typeof request.questionInstanceId !== 'string') {
        return ack({ ok: false, error: 'Invalid answer submission.' });
      }
      try {
        if (!socket.data.playerId) throw new GameError('Join the game before answering.');
        engine.submitAnswer(socket.data.playerId, request.questionInstanceId, request.answer);
        ack({ ok: true, data: undefined });
        broadcast(true, socket.data.playerId);
      } catch (error) {
        ack({ ok: false, error: errorMessage(error) });
      }
    });

    socket.on('host:command', async (input, ack) => {
      if (typeof ack !== 'function') {
        socket.emit('session:error', 'Host commands require an acknowledgement.');
        return;
      }
      if (!socket.data.host) return ack({ ok: false, error: 'Host authorization required.' });
      const parsed = hostCommandSchema.safeParse(input);
      if (!parsed.success) return ack({ ok: false, error: 'Invalid host command. Check the values and try again.' });
      if (options.production && parsed.data.action.type === 'restartQuiz') {
        return ack({ ok: false, error: 'Restart quiz is only available in development mode.' });
      }
      try {
        let updatedQuiz;
        let updatedSettings;
        let updatedDurations;
        if (parsed.data.action.type === 'restartQuiz') {
          updatedQuiz = await activeStorage.load();
          updatedSettings = settingsSchema.parse({
            ...new GameEngine(updatedQuiz).settings,
            title: updatedQuiz.title,
            ...options.gameSetup,
            ...settingsStorage?.load(updatedQuiz.id),
          });
          updatedDurations = await probeMediaDurations(updatedQuiz,
            activeStorage instanceof ArchiveQuizStorage ? activeStorage.mediaRoot : options.quizMediaRoot ?? bundledMediaRoot,
            options.quizMediaRoot ? '/media/quiz/' : '/media/');
        }
        const previousRevision = engine.revision;
        const saveGlobalReviewSetting = options.saveShowMissingAnswerGroup;
        engine.command(parsed.data, settingsStorage ? (settings) => {
          try {
            settingsStorage!.save(engine.quiz.id, settings);
          } catch (cause) {
            if (cause instanceof ArchiveConflictError) throw new GameError('The quiz file changed. Restart the server before saving game setup.');
            console.error('Unable to save quiz settings:', cause);
            throw new GameError('Unable to save quiz settings to disk. Setup was not changed. Check the server console.');
          }
        } : undefined, saveGlobalReviewSetting ? (enabled) => {
          try {
            saveGlobalReviewSetting(enabled);
          } catch (cause) {
            console.error('Unable to save global review settings:', cause);
            throw new GameError('Unable to save global review settings. Check the server console.');
          }
        } : undefined);
        if (parsed.data.action.type === 'removePlayer') {
          const removedId = parsed.data.action.playerId;
          for (const [token, playerId] of tokens) if (playerId === removedId) tokens.delete(token);
          for (const client of io.sockets.sockets.values()) {
            if (client.data.playerId === removedId) {
              delete client.data.playerId;
              client.emit('player:identity', { playerId: null });
              client.emit('session:error', 'The host removed your player. You can join again.');
            }
          }
        }
        if (parsed.data.action.type === 'restartQuiz' && engine.revision !== previousRevision) {
          if (updatedQuiz && updatedSettings && updatedDurations) engine.reloadQuiz(updatedQuiz, updatedSettings, updatedDurations);
          tokens.clear();
          for (const client of io.sockets.sockets.values()) {
            if (client.data.playerId) {
              delete client.data.playerId;
              client.emit('player:identity', { playerId: null });
              client.emit('session:error', 'The host restarted the quiz. Please join again.');
            }
          }
        }
        if (engine.revision !== previousRevision) socket.to('simulation-hosts').emit('host:activity', parsed.data.action.type);
        ack({ ok: true, data: undefined });
        broadcast();
      } catch (error) {
        ack({ ok: false, error: errorMessage(error) });
        socket.emit('session:snapshot', engine.snapshot(true));
      }
    });

    socket.on('disconnect', () => {
      const playerId = socket.data.playerId;
      if (playerId && ![...io.sockets.sockets.values()].some((s) => s.data.playerId === playerId)) {
        engine.setConnected(playerId, false);
        broadcast();
      }
    });
  });

  const interval = setInterval(() => {
    const revision = engine.revision;
    engine.tick();
    const state = engine.snapshot();
    if (engine.revision !== revision || state.phase === 'STARTING' || state.phase === 'NEXT_ROUND' || state.phase === 'BUZZ_RESULT' || state.phase === 'REVIEW_GROUP' || state.displayClockRunning || (state.settings.lockoutSeconds > 0
      && (state.phase === 'QUESTION_OPEN' || state.phase === 'ANSWERING'))) broadcast(engine.revision !== revision);
    for (const [address, failures] of failedHosts) {
      if (Date.now() - failures.since > 60000) failedHosts.delete(address);
    }
  }, 200);
  interval.unref();
  io.engine.on('close', () => clearInterval(interval));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.get('/api/info', (_req, res) => {
    res.json({ joinUrls: joinUrls(), selectedJoinUrl: currentJoinUrl(),
      preferredJoinUrl: joinOrigin ? `${joinOrigin}/play` : undefined, source: 'quiz archive',
      serverSettings, branding, development: !options.production });
  });

  let closeVite: (() => Promise<void>) | undefined;
  if (options.serveClient !== false) {
    if (options.production) {
      const html = renderBrandingHtml(await readFile(path.resolve('dist/client/index.html'), 'utf8'), branding);
      app.get(['/', '/index.html', '/display', '/admin', '/play'], (_req, res) => {
        res.type('html').send(html);
      });
      app.use(express.static(path.resolve('dist/client'), { index: false }));
    } else {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        plugins: [{ name: 'runtime-branding', transformIndexHtml: (html) => renderBrandingHtml(html, branding) }],
        server: {
          middlewareMode: true,
          hmr: { server: httpServer },
          fs: { allow: ['src/client', 'src/shared', 'src/public', 'node_modules'].map((directory) => path.resolve(directory)) },
        },
      });
      app.use(vite.middlewares);
      closeVite = async () => {
        // Finish background transforms before closing their file watchers.
        await vite.waitForRequestsIdle();
        await vite.close();
      };
    }
  }
  return {
    app, httpServer, io, engine,
    async close() {
      clearInterval(interval);
      await closeVite?.();
      await new Promise<void>((resolve) => io.close(() => resolve()));
    },
  };
}
