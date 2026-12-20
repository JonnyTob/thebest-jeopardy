import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { io } from 'socket.io-client';
import { createApp } from '../../src/server/app.js';
import { GameEngine } from '../../src/server/engine.js';
import type { Quiz, Snapshot } from '../../src/shared/protocol.js';
import { joinSimulatedPlayers, parseSimulationOptions } from '../../script/simulatePlayers.js';
import { planHostStep } from '../../script/simulatedHost.js';
import { runRehearsal } from '../../script/runRehearsal.js';
import { loadSimulationConfig, seededRandom } from '../../script/simulationConfig.js';
import { SimulationReport } from '../../script/simulationReport.js';

const quiz: Quiz = { id: 1, title: 'Host test', questions: [
  { id: 'one', type: 'text', mode: 'type-and-buzz', question: 'Test', answer: 'Secret',
    fixedPoints: 100, buzzPoints: 400, typingSeconds: 2, timerSeconds: 3 },
] };
const base = new GameEngine(quiz).snapshot(true);
const config = { ...loadSimulationConfig('mixed'), welcomeSeconds: 0, lobbySeconds: 0, answerRevealSeconds: 0,
  privateApprovalDelayMs: 0, individualReviewSeconds: 0, leaderboardSeconds: 0, buzzRulingMinSeconds: 0,
  buzzRulingMaxSeconds: 0, buzzCorrectProbability: 1, submissionProbability: 1, buzzProbability: 1,
  reviewCorrectProbability: 1, maxIndividualReviews: 1, privateApprovalPercent: 50 };

test('automation requires explicit local mode and validates options', () => {
  assert.equal(parseSimulationOptions(['--auto-host', '--seed', '0']).seed, 0);
  assert.equal(parseSimulationOptions(['--auto-review']).mode, 'review');
  assert.throws(() => parseSimulationOptions(['--auto-host', '--auto-review']));
  assert.throws(() => parseSimulationOptions(['--auto-host', '--url', 'https://example.com']));
  assert.throws(() => parseSimulationOptions(['--auto-host', '--seed', '-1']));
  assert.throws(() => loadSimulationConfig('unknown'));
  const a = seededRandom(123), b = seededRandom(123);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
});

test('private quota excludes missing and judged entries; review-only never progresses the game', () => {
  const closed: Snapshot = { ...base, phase: 'QUESTION_CLOSED', question: quiz.questions[0], hostSubmissions: [
    { playerId: 'missing', answer: null, correct: null }, { playerId: 'done', answer: 'a', correct: true },
    { playerId: 'first', answer: 'b', correct: null }, { playerId: 'last', answer: 'c', correct: null },
  ] };
  const plan = (s: Snapshot, reviewMode = config.reviewMode, manual = false) =>
    planHostStep(s, manual ? 'review' : 'automatic', { ...config, reviewMode }, () => 0, id => id === 'last')?.action;
  assert.deepEqual(plan(closed), { type: 'judgeSubmission', playerId: 'first', correct: false });
  assert.deepEqual(plan(closed, 'individual'), { type: 'startReview' });
  closed.hostSubmissions![2].correct = false;
  assert.deepEqual(plan(closed, 'fast'), { type: 'judgeSubmission', playerId: 'last', correct: true });
  assert.deepEqual(plan(closed), { type: 'startReview' });
  assert.equal(plan(closed, 'mixed', true), undefined);
  assert.equal(plan(base, 'mixed', true), undefined);
  const review: Snapshot = { ...closed, phase: 'REVIEW', review: closed.hostSubmissions![3] };
  assert.deepEqual(plan(review, 'mixed', true), { type: 'judgeReview', correct: true });
  assert.equal(plan({ ...review, reviewResultId: 'hold' }), undefined);
  assert.equal(plan({ ...review, phase: 'REVIEW_GROUP' }), undefined);
  assert.deepEqual(plan({ ...base, phase: 'GAME_FINISHED', podium: { cues: [], musicStartMs: 100, completeMs: 500 },
    endGameElapsedMs: 250 }), 'finish');
});

async function fixture() {
  const app = await createApp({ storage: { load: async () => quiz }, passcode: '', serveClient: false,
    serverSettings: { requireAdminPasscode: false, typeBuzzAnnouncementSeconds: 1, podiumIntroSeconds: 0,
      podiumFanfare: null, podiumWinnerFanfare: null, podiumMusicDelaySeconds: 0, podiumLeaderboardDelaySeconds: 0 } });
  app.httpServer.listen(0, '127.0.0.1');
  await once(app.httpServer, 'listening');
  const address = app.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const directory = mkdtempSync(path.join(tmpdir(), 'kaboot-host-'));
  const options = { url: `http://127.0.0.1:${address.port}`, count: 3, seed: 123, mode: 'automatic' as const };
  return { app, options, directory, report: new SimulationReport(directory), async close() {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  } };
}

test('real sockets: automatic host waits for typing, judges the buzz, runs both reviews and reaches podium', { timeout: 35000 }, async () => {
  const f = await fixture();
  try {
    await runRehearsal(f.options, joinSimulatedPlayers, config, f.report);
    assert.equal(f.app.engine.snapshot().phase, 'GAME_FINISHED');
    assert.deepEqual(f.app.engine.snapshot().players.map(p => p.score).sort(), [100, 100, 400]);
    assert.equal(f.report.counts.submissions, 3);
    assert.equal(f.report.counts.privateReviews, 1);
    assert.equal(f.report.counts.individualReviews, 1);
    assert.equal(f.report.counts.buzzRulings, 1);
    const text = readFileSync(path.join(f.directory, readdirSync(f.directory)[0]), 'utf8');
    assert.doesNotMatch(text, /Secret/);
    assert.equal(JSON.parse(text).result, 'PASS');
  } finally { await f.close(); }
});

test('automatic host refuses an occupied lobby before joining', async () => {
  const f = await fixture();
  try {
    f.app.engine.join({ name: 'Guest', avatarId: 'cat' });
    await assert.rejects(runRehearsal(f.options, joinSimulatedPlayers, config, f.report), /empty test lobby/);
    assert.equal(f.app.engine.players.size, 1);
  } finally { await f.close(); }
});

test('manual takeover cancels a scheduled automatic command', { timeout: 10000 }, async () => {
  const f = await fixture();
  const admin = io(f.options.url, { auth: { role: 'host' } });
  try {
    const snapshot = () => new Promise<Snapshot>(resolve => admin.once('session:snapshot', resolve));
    await snapshot();
    const run = runRehearsal({ ...f.options, count: 1 }, joinSimulatedPlayers, { ...config, welcomeSeconds: 5 }, f.report);
    const rejected = assert.rejects(run, /Another host took control/);
    let state: Snapshot;
    do { state = await snapshot(); } while (!state.players.length);
    await admin.emitWithAck('host:command', { id: randomUUID(), revision: state.revision, action: { type: 'nextStartup' } });
    await rejected;
    assert.equal(f.app.engine.snapshot().phase, 'LOBBY');
  } finally { admin.disconnect(); await f.close(); }
});