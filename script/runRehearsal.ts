import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { io, type Socket } from 'socket.io-client';
import type { ClientEvents, ServerEvents, Snapshot } from '../src/shared/protocol.js';
import type { joinSimulatedPlayers, PlayerOptions } from './simulatePlayers.js';
import { createPlayerSimulator } from './simulatedPlayers.js';
import { phaseBudgetMs, planHostStep } from './simulatedHost.js';
import { loadSimulationConfig, seededRandom, type HostMode } from './simulationConfig.js';
import { SimulationReport } from './simulationReport.js';

type Options = PlayerOptions & { mode: HostMode; seed: number; review?: string };
type GameSocket = Socket<ServerEvents, ClientEvents>;

export async function runRehearsal(options: Options, joinPlayers: typeof joinSimulatedPlayers,
  config = loadSimulationConfig(options.review), report = new SimulationReport()) {
  const { mode, seed, count } = options;
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(options.url).hostname)) throw new Error('Automation requires a loopback server.');
  const random = seededRandom(seed);
  const answerRandom = seededRandom(seed + 3);
  const rulings = new Map<string, boolean>();
  const controller = new AbortController();
  const { signal } = controller;
  const fail = (message: string) => controller.abort(new Error(message));
  const interrupt = () => fail('Simulation interrupted');
  const sleep = (ms: number) => wait(ms, undefined, { signal });
  const host: GameSocket = io(options.url, { autoConnect: false, reconnection: false, forceNew: true,
    auth: { role: 'host', simulation: true, passcode: process.env.HOST_PASSCODE } });
  const sockets: GameSocket[] = [];
  const ids = new Set<string>();
  let current: Snapshot | undefined;
  let running = false;
  let failure: string | undefined;
  const simulator = createPlayerSimulator({ ...config, random: seededRandom(seed + 1),
    log: () => {}, error: () => {}, onFatal: () => fail('Player acknowledgement failed'),
    answerFor(state, id, placeholder) {
      // Only this test controller sees the host key. No change to player snapshots.
      const answer = current?.questionInstanceId === state.questionInstanceId ? current?.privateAnswer?.trim() : undefined;
      const correct = answerRandom() < config.reviewCorrectProbability;
      rulings.set(`${state.questionInstanceId}:${id}`, correct);
      if (!correct) return placeholder === answer ? '?' : placeholder;
      return answer && answer.length <= state.settings.maxAnswerLength ? answer : 'OK'.slice(0, state.settings.maxAnswerLength);
    },
    onResult(action, rejection) {
      if (!rejection) report.counts[action === 'buzz' ? 'buzzes' : 'submissions']++;
      else if (/^(Buzzers are not open|Buzzers are closed|Submissions are not open|Submissions are closed)\./.test(rejection)) {
        report.counts.raceRejections++;
      } else {
        report.counts.unexpectedRejections++;
        fail(`${action} rejected: ${rejection}`);
      }
    },
  });

  host.on('connect_error', error => fail(error.message));
  host.on('disconnect', () => fail('Host disconnected'));
  host.on('host:activity', type => {
    if (mode === 'automatic' || ['judge', 'judgeSubmission', 'judgeReview', 'restartQuiz', 'removePlayer'].includes(type)) {
      fail(`Another host took control (${type})`);
    }
  });
  host.on('session:snapshot', state => {
    if (current && current.quizId !== state.quizId) fail('Active quiz changed');
    current = state;
    if (!running) {
      if (state.phase !== 'LOBBY' || (mode === 'automatic' && state.startupStep !== 'welcome')) fail('Expected a fresh welcome lobby');
      if (state.players.length > count) fail('Unexpected player joined');
      return;
    }
    if (state.players.length !== count || state.players.some(p => !ids.has(p.id) || !p.connected)) fail('Unexpected player or disconnect');
    report.observe(state);
  });

  async function waitForSnapshot(predicate: (s: Snapshot) => boolean) {
    const deadline = performance.now() + 5000;
    while (!current || !predicate(current)) {
      if (performance.now() > deadline) throw new Error('Timed out waiting for host snapshot');
      await sleep(20);
    }
    signal.throwIfAborted();
    return current;
  }

  async function play() {
    let lastPhase = '';
    for (;;) {
      signal.throwIfAborted();
      const state = current!;
      if (lastPhase !== state.phase) {
        console.log(state.questionIndex < 0 ? state.phase : `Question ${state.questionIndex + 1}/${state.questionCount}: ${state.phase}`);
        lastPhase = state.phase;
      }
      const step = planHostStep(state, mode, config, random, id => {
        const correct = rulings.get(`${state.questionInstanceId}:${id}`);
        if (correct === undefined) throw new Error('No simulated ruling for this submission');
        return correct;
      });
      if (!step) {
        const humanTurn = mode === 'review' && (state.paused || ['LOBBY', 'QUESTION_CLOSED', 'ANSWER_REVEALED', 'REVIEW_COMPLETE'].includes(state.phase));
        const deadline = performance.now() + phaseBudgetMs(state) + config.stallTimeoutSeconds * 1000;
        while (current?.revision === state.revision) {
          if (!humanTurn && performance.now() >= deadline) throw new Error(`Stalled in ${state.phase}`);
          await sleep(50);
        }
        continue;
      }
      await sleep(step.delayMs);
      signal.throwIfAborted();
      if (current?.revision !== state.revision) continue;
      if (step.action === 'finish') {
        if (report.questions.size !== state.questionCount) throw new Error('Not all questions opened');
        return;
      }
      const started = performance.now();
      const result = await host.timeout(5000).emitWithAck('host:command', {
        id: randomUUID(), revision: state.revision, action: step.action,
      });
      if (!result.ok) {
        // A media timer may have finished while the command was in transit.
        if (result.error.startsWith('Game state changed.')) {
          await waitForSnapshot(next => next.revision > state.revision);
          continue;
        }
        report.counts.unexpectedRejections++;
        throw new Error(`${step.action.type}: ${result.error}`);
      }
      report.command(step.action, Math.round(performance.now() - started));
      await waitForSnapshot(next => next.revision > state.revision);
    }
  }

  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    console.log(`Simulation: ${mode}, ${config.reviewMode} review, seed ${seed}, ${count} players`);
    host.connect();
    const lobby = await waitForSnapshot(() => true);
    if (lobby.players.length || lobby.wifi) throw new Error('Use an empty test lobby without published Wi-Fi');
    if (count > lobby.serverSettings.maxPlayers) throw new Error('Player count exceeds server capacity');
    if (!lobby.questionCount) throw new Error('No enabled questions');
    await joinPlayers(options, socket => {
      sockets.push(socket);
      simulator.attach(socket);
      socket.on('disconnect', () => fail('Simulated player disconnected'));
      socket.on('session:error', fail);
    }, { random: seededRandom(seed + 2), signal, onJoin: id => ids.add(id) });
    const joined = await waitForSnapshot(s => s.players.length === count);
    if (joined.players.some(p => !ids.has(p.id) || !p.connected)) throw new Error('Unexpected lobby roster');
    running = true;
    simulator.start();
    console.log(`${count} players joined.${mode === 'review' ? ' Use /admin to start and advance the game.' : ''}`);
    await play();
  } catch (cause) {
    const error = signal.reason ?? cause;
    failure = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    simulator.stop();
    host.disconnect();
    for (const socket of sockets) socket.disconnect();
    report.save(mode, seed, config, count, current, failure);
  }
}