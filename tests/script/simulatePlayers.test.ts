import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../../src/server/app.js';
import { parseSimulationOptions } from '../../script/simulatePlayers.js';

test('simulation command accepts count and URL without a layout-only mode', () => {
  assert.deepEqual(parseSimulationOptions([]), { count: 12, url: 'http://localhost:3000', help: false });
  assert.deepEqual(parseSimulationOptions(['--count', '1', '--url', 'http://127.0.0.1:3100']),
    { count: 1, url: 'http://127.0.0.1:3100', help: false });
  assert.throws(() => parseSimulationOptions(['--play']), /Unknown option/);
});

test('simulated player submits after the host advances startup and opens a question', { timeout: 20000 }, async () => {
  const app = await createApp({
    storage: { load: async () => ({ id: 1, title: 'Simulation', questions: [
      { id: 'one', type: 'text', mode: 'typed', question: 'Clue', answer: 'SECRET', fixedPoints: 100, timerSeconds: 10 },
    ] }) },
    passcode: 'test-host-passcode', serveClient: false,
  });
  await new Promise<void>((resolve) => app.httpServer.listen(0, '127.0.0.1', resolve));
  const address = app.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const child = spawn(process.execPath, ['--import', 'tsx', 'script/simulatePlayers.ts',
    '--count', '1', '--url', `http://127.0.0.1:${address.port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  let output = '';
  let errors = '';
  child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk: Buffer) => { errors += chunk.toString(); });
  const waitFor = async (predicate: () => boolean) => {
    const deadline = Date.now() + 14000;
    while (!predicate()) {
      if (child.exitCode !== null || Date.now() >= deadline) throw new Error(`Simulation timed out: ${output}\n${errors}`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
  try {
    await waitFor(() => output.includes('1 players joined and connected'));
    assert.equal(app.engine.snapshot().phase, 'LOBBY');
    for (let i = 0; i < 2; i++) app.engine.command({ id: randomUUID(), revision: app.engine.revision, action: { type: 'nextStartup' } });
    app.engine.command({ id: randomUUID(), revision: app.engine.revision, action: { type: 'start' } });
    await waitFor(() => app.engine.snapshot().submissionCount === 1);
    await waitFor(() => output.includes('submitted'));
    assert.match(output, /submitted/);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGINT');
      await exited;
    }
    await app.close();
  }
});
