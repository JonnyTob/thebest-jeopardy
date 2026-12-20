import { randomInt } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { io, type Socket } from 'socket.io-client';
import { avatars, type ClientEvents, type ServerEvents, type Snapshot } from '../src/shared/protocol.js';
import { createPlayerSimulator } from './simulatedPlayers.js';
import type { HostMode } from './simulationConfig.js';
import { runRehearsal } from './runRehearsal.js';

const names = ['Alex', 'Sam', 'Charlie', 'Morgan', 'Robin', 'Jo', 'Taylor', 'Max', 'Sky', 'Jamie', 'Casey', 'Quinn'];
export interface PlayerOptions {
  count: number;
  url: string;
}
type PlayerSocket = Socket<ServerEvents, ClientEvents>;

export function parseSimulationOptions(args: string[]): PlayerOptions & { help: boolean; mode?: HostMode; seed?: number; review?: string } {
  const { values } = parseArgs({
    args,
    options: {
      count: { type: 'string', default: '12' },
      url: { type: 'string', default: 'http://localhost:3000' },
      'auto-host': { type: 'boolean' },
      'auto-review': { type: 'boolean' },
      review: { type: 'string' },
      seed: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const count = Number(values.count);
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    throw new Error('--count must be a whole number between 1 and 100.');
  }
  const url = new URL(values.url);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash) {
    throw new Error('--url must be a server origin, such as http://localhost:3000 (without /play).');
  }
  const base = { count, url: url.origin, help: values.help };
  if (values['auto-host'] && values['auto-review']) throw new Error('Choose either --auto-host or --auto-review.');
  if (!values['auto-host'] && !values['auto-review']) {
    if (values.review !== undefined || values.seed !== undefined) throw new Error('--review and --seed require automation.');
    return base;
  }
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Automation requires a loopback server.');
  const seed = values.seed === undefined ? randomInt(2 ** 32) : Number(values.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32 || values.seed === '') throw new Error('Use a 32-bit unsigned integer for --seed.');
  return { ...base, mode: values['auto-host'] ? 'automatic' : 'review', seed, review: values.review };
}

export async function joinSimulatedPlayers(
  options: PlayerOptions,
  attach?: (socket: PlayerSocket) => void,
  scheduling: { random?: () => number; signal?: AbortSignal; onJoin?: (id: string) => void } = {},
): Promise<PlayerSocket[]> {
  const sockets: PlayerSocket[] = [];
  const controller = new AbortController();
  const abort = () => controller.abort(scheduling.signal?.reason);
  const disconnect = () => { for (const socket of sockets) socket.disconnect(); };
  if (scheduling.signal?.aborted) abort();
  else scheduling.signal?.addEventListener('abort', abort, { once: true });
  controller.signal.addEventListener('abort', disconnect, { once: true });

  function createSocket() {
    const socket: PlayerSocket = io(options.url, {
      auth: { role: 'player' },
      autoConnect: false,
      reconnection: false,
      timeout: 5000,
      forceNew: true,
    });
    sockets.push(socket);
    attach?.(socket);
    return socket;
  }

  function connect(socket: PlayerSocket): Promise<Snapshot> {
    controller.signal.throwIfAborted();
    return new Promise<Snapshot>((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error('Timed out waiting for the server settings.')); }, 5000);
      const received = (snapshot: Snapshot) => { cleanup(); resolve(snapshot); };
      const failed = (error: Error) => { cleanup(); reject(error); };
      const cancelled = () => { cleanup(); reject(controller.signal.reason); };
      const cleanup = () => {
        clearTimeout(timer);
        socket.off('session:snapshot', received);
        socket.off('connect_error', failed);
        controller.signal.removeEventListener('abort', cancelled);
      };
      socket.once('session:snapshot', received);
      socket.once('connect_error', failed);
      controller.signal.addEventListener('abort', cancelled, { once: true });
      socket.connect();
    });
  }

  function nameLimit(state: Snapshot): number {
    const limit = state.serverSettings?.maxPlayerNameLength;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error('The server did not provide a valid player name length limit.');
    }
    const capacity = 36 ** Math.min(limit, 4);
    if (options.count > capacity) {
      throw new Error(`Cannot generate ${options.count} distinct names with the server's ${limit}-character limit.`);
    }
    return limit;
  }

  try {
    controller.signal.throwIfAborted();
    const first = createSocket();
    const firstLimit = nameLimit(await connect(first));
    const random = scheduling.random ?? Math.random;
    const windowMs = options.count * 500;
    // Each staggered join waits on the same cancellation signal.
    setMaxListeners(options.count + 2, controller.signal);
    await Promise.all(Array.from({ length: options.count }, async (_, index) => {
      const delayMs = Math.floor(random() * (windowMs + 1));
      await wait(delayMs, undefined, { signal: controller.signal });
      controller.signal.throwIfAborted();
      const socket = index === 0 ? first : createSocket();
      const limit = index === 0 ? firstLimit : nameLimit(await connect(socket));
      controller.signal.throwIfAborted();
      const suffixLength = Math.min(limit, 4);
      const capacity = 36 ** suffixLength;
      const prefix = limit >= 6 ? `${names[randomInt(names.length)].slice(0, limit - suffixLength - 1)}-` : '';
      const start = randomInt(capacity);
      let joined = false;
      for (let attempt = 0; attempt < Math.min(capacity, 1296); attempt++) {
        controller.signal.throwIfAborted();
        const suffix = ((start + attempt) % capacity).toString(36).padStart(suffixLength, '0');
        const result = await socket.timeout(5000).emitWithAck('player:join', {
          name: `${prefix}${suffix}`,
          avatarId: avatars[randomInt(avatars.length)],
        });
        controller.signal.throwIfAborted();
        if (result.ok) {
          scheduling.onJoin?.(result.data.playerId);
          socket.auth = { role: 'player', token: result.data.token };
          joined = true;
          break;
        }
        if (result.error !== 'That nickname is already in use.') throw new Error(result.error);
      }
      if (!joined) throw new Error(`Could not find an unused name within the server's ${limit}-character limit.`);
    }));
    if (sockets.some((socket) => !socket.connected)) {
      throw new Error('A simulated player disconnected before all players could join.');
    }
    return sockets;
  } catch (error) {
    controller.abort();
    disconnect();
    if (!scheduling.signal?.aborted && sockets.length > 1) console.error('Some players may have joined before the failure; their disconnected entries remain in the game.');
    throw error;
  } finally {
    scheduling.signal?.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', disconnect);
  }
}

async function main() {
  const options = parseSimulationOptions(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: npm run simulate-players -- [--count 12] [--url http://localhost:3000] [--auto-host | --auto-review] [--review fast|mixed|individual] [--seed N]');
    console.log('Joins simulated players who buzz and submit placeholder answers.');
    console.log('Players join at random times within count x 0.5 seconds.');
    console.log('Manual by default. Automation requires an empty local test lobby and HOST_PASSCODE if enabled.');
    console.log('--auto-review judges only; --auto-host runs the entire quiz.');
    console.log('Ctrl+C disconnects players, but their entries and scores remain.');
    return;
  }
  if (options.mode && options.seed !== undefined) {
    return runRehearsal({ ...options, mode: options.mode, seed: options.seed }, joinSimulatedPlayers);
  }
  console.log(`Joining ${options.count} simulated players at ${options.url} over up to ${options.count * 0.5} seconds...`);
  const controller = new AbortController();
  const sockets: PlayerSocket[] = [];
  let stopped = false;
  const simulator = createPlayerSimulator({ onFatal: () => { process.exitCode = 1; stop(); } });
  function stop() {
    if (stopped) return;
    stopped = true;
    controller.abort();
    simulator.stop();
    for (const socket of sockets) socket.disconnect();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    console.log(`Simulated players disconnected. Their names and scores remain in the game.`);
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  simulator.start();
  try {
    sockets.push(...await joinSimulatedPlayers(options, simulator.attach, { signal: controller.signal }));
  } catch (error) {
    if (stopped) return;
    simulator.stop();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    throw error;
  }
  console.log(`${sockets.length} players joined and connected. Start the quiz in /admin.`);
  console.log('Players will buzz and submit placeholder answers. Start and judge the game in the host console.');
  console.log('Press Ctrl+C to disconnect. Remove offline players in admin between questions, or restart the server.');
  for (const socket of sockets) {
    socket.on('disconnect', (reason) => {
      if (stopped) return;
      console.error(`A simulated player disconnected (${reason}). Stopping this batch; rerun the command to join a new batch.`);
      process.exitCode = 1;
      stop();
    });
    socket.on('session:error', (message) => console.error(`Simulated player: ${message}`));
    socket.on('player:identity', ({ playerId }) => {
      if (!playerId && !stopped) {
        console.error('A simulated player was removed from the game. Stopping this batch.');
        process.exitCode = 1;
        stop();
      }
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  void main().catch((error: unknown) => {
    console.error(`Simulation failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
