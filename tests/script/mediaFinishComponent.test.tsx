import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { containedImageRect, Media } from '../../src/client/components/Media.js';
import { GameEngine } from '../../src/server/engine.js';
import type { HostAction, Snapshot } from '../../src/shared/protocol.js';
import type { Session } from '../../src/client/session.js';

// The browser injects branding before the client modules load.
const previousDocument = globalThis.document;
Object.assign(globalThis, { document: { getElementById: () => ({ textContent: '{}' }) } });
const { QuestionClue } = await import('../../src/client/components/QuestionClue.js');
const { useAnimatedSnapshot, SessionContext } = await import('../../src/client/session.js');
const { AdminConsole } = await import('../../src/client/pages/AdminPage.js');
const { PlayPage } = await import('../../src/client/pages/PlayPage.js');
const { DisplayPage } = await import('../../src/client/pages/DisplayPage.js');
Object.assign(globalThis, { document: previousDocument });

const game = new GameEngine({ id: 1, title: 'Test', questions: [
  { id: 'one', type: 'video', mode: 'buzzer', question: 'Watch', answer: 'Answer', media: '/media/a.mp4' },
] });
const base: Snapshot = { ...game.snapshot(), phase: 'MEDIA_FINISH', clockRunning: false,
  displayClockRunning: true, clueElapsedMs: 2000, displayElapsedMs: 2000, currentPoints: 500,
  pointsAtBuzz: 500, mediaPositionSeconds: 4, mediaFinishRemainingMs: 3000, mediaFinishNeedsSkip: false,
  revealProgress: 0.2, question: { id: 'one', type: 'video', mode: 'buzzer', question: 'Watch', media: '/media/a.mp4',
    playback: { startSeconds: 2, endSeconds: 7 }, reveal: { effect: 'tiles', durationSeconds: 10, columns: 2, rows: 2, seed: 1 } } };

function makeMedia() {
  return { currentTime: 0, duration: 7, paused: true, plays: 0, pauses: 0, onended: null as (() => void) | null,
    play() { this.plays++; this.paused = false; return Promise.resolve(); },
    pause() { this.pauses++; this.paused = true; },
  };
}

test('the React interpolation hook advances only the display clock and clamps known finishes', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  let result: Snapshot | null = null;
  function Probe({ state, connected = true }: { state: Snapshot; connected?: boolean }) {
    result = useAnimatedSnapshot(state, 1000, connected);
    return null;
  }
  let view!: ReactTestRenderer;
  await act(async () => { view = create(createElement(Probe, { state: base })); });
  async function advance(time: number) {
    now = time;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 70)); });
    assert.ok(result);
    return result as Snapshot;
  }
  let animated = await advance(2500);
  assert.equal(animated.clueElapsedMs, 2000);
  assert.equal(animated.currentPoints, 500);
  assert.equal(animated.displayElapsedMs, 3500);
  assert.equal(animated.mediaPositionSeconds, 5.5);
  assert.equal(animated.mediaFinishRemainingMs, 1500);
  assert.equal(animated.revealProgress, 0.35);
  animated = await advance(9000);
  assert.equal(animated.displayElapsedMs, 5000);
  assert.equal(animated.mediaPositionSeconds, 7);
  assert.equal(animated.mediaFinishRemainingMs, 0);
  assert.equal(animated.displayClockRunning, false);
  assert.equal(animated.revealProgress, 0.5);
  await act(async () => { view.update(createElement(Probe, { state: { ...base, mediaFinishRemainingMs: null, mediaFinishNeedsSkip: true } })); });
  animated = result as unknown as Snapshot;
  assert.equal(animated.mediaPositionSeconds, 12);
  assert.equal(animated.mediaFinishRemainingMs, null);
  assert.equal(animated.displayClockRunning, true);
  await act(async () => { view.update(createElement(Probe, { state: base, connected: false })); });
  animated = result as unknown as Snapshot;
  assert.equal(animated.mediaPositionSeconds, 4);
  assert.equal(animated.displayClockRunning, false);
  await act(async () => { view.unmount(); });
});

test('running question advances its submission and video clocks once each', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  let result: Snapshot | null = null;
  function Probe({ state }: { state: Snapshot }) {
    result = useAnimatedSnapshot(state, 1000, true);
    return null;
  }
  const open = { ...base, phase: 'QUESTION_OPEN' as const, clockRunning: true,
    mediaFinishRemainingMs: null, pointsAtBuzz: null };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(createElement(Probe, { state: open })); });
  now = 2500;
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 70)); });
  const animated = result as Snapshot | null;
  assert.ok(animated);
  assert.equal(animated.clueElapsedMs, 3500);
  assert.equal(animated.displayElapsedMs, 3500);
  assert.equal(animated.mediaPositionSeconds, 5.5);
  await act(async () => { view.unmount(); });
});

test('video stays mounted through result and resumes, stops at finish, restarts and pauses on disconnect', async () => {
  const media = makeMedia();
  let view!: ReactTestRenderer;
  const held = { ...base, phase: 'BUZZ_RESULT' as const, displayClockRunning: false, mediaFinishRemainingMs: null };
  await act(async () => { view = create(createElement(QuestionClue, { state: held }), { createNodeMock: () => media }); });
  const video = view.root.findByType('video');
  await act(async () => { video.props.onLoadedMetadata(); });
  assert.equal(media.plays, 0);
  assert.equal(media.currentTime, 4);
  await act(async () => { view.update(createElement(QuestionClue, { state: base })); });
  assert.equal(view.root.findByType('video'), video);
  assert.equal(media.plays, 1);
  assert.equal(media.paused, false);
  media.currentTime = 7.2;
  await act(async () => { video.props.onTimeUpdate(); });
  assert.equal(media.currentTime, 7);
  assert.equal(media.paused, true);
  await act(async () => { view.update(createElement(QuestionClue, { state: { ...base, mediaPositionSeconds: 6.9, mediaFinishRemainingMs: 100 } })); });
  assert.equal(media.plays, 1, 'a stale snapshot does not replay after reaching the finish');
  await act(async () => { view.update(createElement(QuestionClue, { state: { ...base, mediaVersion: 1, mediaPositionSeconds: 2, mediaFinishRemainingMs: 5000 } })); });
  assert.equal(media.currentTime, 2);
  assert.equal(media.plays, 2);
  await act(async () => { view.update(createElement(QuestionClue, { state: { ...base, mediaVersion: 1, mediaPositionSeconds: 3, displayClockRunning: false } })); });
  assert.equal(media.paused, true);
  assert.equal(media.currentTime, 3);
  await act(async () => { view.unmount(); });
});

test('typed video keeps playing when submissions close', async () => {
  const media = makeMedia();
  const question = { ...base.question!, mode: 'typed' as const, fixedPoints: 250, timerSeconds: 3 };
  const open = { ...base, question, phase: 'QUESTION_OPEN' as const, clockRunning: true,
    mediaFinishRemainingMs: null, mediaPositionSeconds: 4 };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(createElement(Media, { state: open }), { createNodeMock: () => media }); });
  await act(async () => { view.root.findByType('video').props.onLoadedMetadata(); });
  assert.equal(media.paused, false);
  const closed = { ...open, phase: 'QUESTION_CLOSED' as const, clockRunning: false,
    displayClockRunning: true, mediaPositionSeconds: 5, mediaFinishRemainingMs: 2000 };
  await act(async () => { view.update(createElement(Media, { state: closed })); });
  assert.equal(media.paused, false);
  await act(async () => { view.update(createElement(Media, { state: { ...closed,
    displayClockRunning: false, mediaPositionSeconds: 7, mediaFinishRemainingMs: null } })); });
  assert.equal(media.paused, true);
  await act(async () => { view.unmount(); });
});

test('playback permission errors from another frame offer a retry', async () => {
  const media = makeMedia();
  let blocked = true;
  media.play = function () {
    this.plays++;
    if (blocked) return Promise.reject({ name: 'NotAllowedError', message: 'Autoplay blocked' });
    this.paused = false;
    return Promise.resolve();
  };
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(createElement(Media, { state: base }), { createNodeMock: () => media }); });
    await act(async () => { view.root.findByType('video').props.onLoadedMetadata(); });
    const retry = view.root.findByType('button');
    assert.match(retry.children.join(''), /Enable TV playback/);
    blocked = false;
    await act(async () => { retry.props.onClick(); });
    assert.equal(media.paused, false);
    assert.equal(view.root.findAllByType('button').length, 0);
  } finally { if (view) await act(async () => { view.unmount(); }); }
});

test('audio resumes after the result and a pending play is paused if disconnected', async () => {
  const previousFrame = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  Object.assign(globalThis, { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} });
  const media = makeMedia();
  let resolvePlay!: () => void;
  media.play = function () { this.plays++; this.paused = false; return new Promise<void>((resolve) => { resolvePlay = resolve; }); };
  const state = { ...base, serverSettings: { ...base.serverSettings, audioCueSound: null }, question: { ...base.question!, type: 'audio' as const, visualizer: { enabled: false, style: 'spectrum' as const } } };
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(createElement(Media, { state: { ...state, phase: 'BUZZ_RESULT', displayClockRunning: false } }),
      { createNodeMock: (element) => element.type === 'canvas' ? { getContext: () => null } : media }); });
    await act(async () => { view.root.findAllByType('audio').at(-1)!.props.onLoadedMetadata(); });
    assert.equal(media.plays, 0);
    await act(async () => { view.update(createElement(Media, { state })); });
    assert.equal(media.plays, 1);
    await act(async () => { view.update(createElement(Media, { state: { ...state, displayClockRunning: false } })); });
    await act(async () => { resolvePlay(); });
    assert.equal(media.paused, true);
  } finally {
    if (view) await act(async () => { view.unmount(); });
    Object.assign(globalThis, { requestAnimationFrame: previousFrame, cancelAnimationFrame: previousCancel });
  }
});

test('looping audio seeks to the synchronized start and stops at the current loop boundary', async () => {
  const previousFrame = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  Object.assign(globalThis, { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} });
  const media = { ...makeMedia(), duration: 27 };
  const state: Snapshot = { ...base, serverSettings: { ...base.serverSettings, audioCueSound: null }, phase: 'QUESTION_OPEN', clockRunning: true, displayClockRunning: true,
    mediaPositionSeconds: 15, mediaDurationSeconds: 27, mediaFinishRemainingMs: null,
    question: { ...base.question!, type: 'audio', visualizer: { enabled: false, style: 'spectrum' },
      playback: { startSeconds: 15, durationSeconds: 8, loop: { increaseSeconds: 2 } } } };
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(createElement(Media, { state }),
      { createNodeMock: (element) => element.type === 'canvas' ? { getContext: () => null } : media }); });
    const audio = view.root.findAllByType('audio').at(-1)!;
    await act(async () => { audio.props.onLoadedMetadata(); });
    assert.equal(media.currentTime, 15);
    assert.equal(media.paused, false);
    media.currentTime = 23.1;
    await act(async () => { audio.props.onTimeUpdate(); });
    assert.equal(media.currentTime, 23);
    assert.equal(media.paused, true);
    await act(async () => { view.update(createElement(Media, { state: { ...state, mediaPositionSeconds: 23 } })); });
    assert.equal(media.currentTime, 15);
    assert.equal(media.paused, false);
    await act(async () => { view.update(createElement(Media, { state: { ...state, phase: 'MEDIA_FINISH',
      clockRunning: false, mediaPositionSeconds: 24, mediaFinishRemainingMs: 9000 } })); });
    assert.equal(media.currentTime, 16);
    await act(async () => { view.update(createElement(Media, { state: { ...state, phase: 'MEDIA_FINISH',
      clockRunning: false, displayClockRunning: false, mediaPositionSeconds: 33, mediaFinishRemainingMs: 0 } })); });
    assert.equal(media.currentTime, 25);
    assert.equal(media.paused, true);
  } finally {
    if (view) await act(async () => { view.unmount(); });
    Object.assign(globalThis, { requestAnimationFrame: previousFrame, cancelAnimationFrame: previousCancel });
  }
});

test('an audio cue plays before the clue and every loop without shortening playback', async () => {
  const previousFrame = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  Object.assign(globalThis, { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} });
  const clue = { ...makeMedia(), duration: 27 };
  const cue = makeMedia();
  const state: Snapshot = { ...base, serverSettings: { ...base.serverSettings, audioCueSound: '/media/shared/beep.mp3' },
    phase: 'QUESTION_OPEN', clockRunning: true, displayClockRunning: true, mediaPositionSeconds: 15, mediaDurationSeconds: 27,
    question: { ...base.question!, type: 'audio', visualizer: { enabled: false, style: 'spectrum' },
      playback: { startSeconds: 15, durationSeconds: 8, loop: { increaseSeconds: 2 } } } };
  let audioElements = 0;
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(createElement(Media, { state }), { createNodeMock: (element) => {
      if (element.type === 'canvas') return { getContext: () => null };
      if (element.type === 'audio') return audioElements++ === 0 ? cue : clue;
      return clue;
    } }); });
    const playback = view.root.findAllByType('audio').at(-1)!;
    await act(async () => { playback.props.onLoadedMetadata(); });
    assert.equal(cue.plays, 1);
    assert.equal(clue.plays, 0);
    // A browser may take time to begin the cue; the clue must still begin at its start.
    await act(async () => { view.update(createElement(Media, { state: { ...state, mediaPositionSeconds: 16 } })); });
    await act(async () => { cue.onended?.(); });
    assert.equal(clue.plays, 1);
    assert.equal(clue.currentTime, 15);
    clue.currentTime = 14;
    await act(async () => { view.update(createElement(Media, { state: { ...state, mediaPositionSeconds: 16.2 } })); });
    assert.equal(clue.currentTime, 15.2);
    await act(async () => { view.update(createElement(Media, { state: { ...state, mediaPositionSeconds: 24 } })); });
    assert.equal(cue.plays, 2);
    await act(async () => { cue.onended?.(); });
    assert.equal(clue.currentTime, 15);
    assert.equal(clue.plays, 2);
  } finally {
    if (view) await act(async () => { view.unmount(); });
    Object.assign(globalThis, { requestAnimationFrame: previousFrame, cancelAnimationFrame: previousCancel });
  }
});

test('host can skip or restart unknown media but cannot adjust scores or remove players; phone buzz is closed', async () => {
  const player = { id: 'alice', name: 'Alice', avatarId: 'fox' as const, score: 500, connected: true, joinedOrder: 0 };
  const state = { ...base, players: [player], leaderboardIds: [player.id], activePlayerId: player.id,
    canUndo: true, mediaFinishRemainingMs: null, mediaFinishNeedsSkip: true };
  const actions: HostAction[] = [];
  const session: Session = { state, receivedAt: performance.now(), connected: true, playerId: player.id,
    error: null, pending: false, clearError: () => {}, command: async (action) => { actions.push(action); return true; },
    join: async () => true, buzz: async () => true, submitAnswer: async () => true };
  let view!: ReactTestRenderer;
  const render = (child: React.ReactNode) => createElement(MemoryRouter, null,
    createElement(SessionContext.Provider, { value: session }, child));
  await act(async () => { view = create(render(createElement(AdminConsole, { logout: () => {}, requirePasscode: false, development: false }))); });
  const button = (label: string) => view.root.findAllByType('button').find((item) => item.children.join('').includes(label))!;
  assert.ok(JSON.stringify(view.toJSON()).includes('Duration unknown'));
  assert.equal(button('Skip finishing media').props.disabled, false);
  assert.equal(button('Restart media only').props.disabled, false);
  assert.equal(button('Close / skip question').props.disabled, true);
  assert.equal(button('Pause clue').props.disabled, true);
  assert.equal(button('Remove').props.disabled, true);
  assert.equal(view.root.findByProps({ 'aria-label': "Adjust Alice's score" }).props.disabled, true);
  assert.equal(button('Undo last score change').props.disabled, false);
  assert.equal(button('Reset this question').props.disabled, false);
  await act(async () => { button('Skip finishing media').props.onClick(); button('Restart media only').props.onClick(); });
  assert.deepEqual(actions, [{ type: 'skipMedia' }, { type: 'restartMedia' }]);
  await act(async () => { view.update(render(createElement(PlayPage))); });
  assert.ok(JSON.stringify(view.toJSON()).includes('Finishing the clue'));
  assert.equal(view.root.findAllByType('button').find((item) => item.props.className === 'buzz-button')?.props.disabled, true);
  await act(async () => { view.update(render(createElement(DisplayPage))); });
  const television = JSON.stringify(view.toJSON());
  assert.ok(television.includes('FINISHING CLUE'));
  assert.ok(television.includes('Buzzing is closed'));
  assert.ok(!television.includes('The floor is yours'));
  await act(async () => { view.unmount(); });
});

test('audio and video editor previews mount media, and audio loops using browser metadata before saving', async () => {
  const previousFrame = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  Object.assign(globalThis, { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} });
  const audio = makeMedia();
  const audioState: Snapshot = { ...base, serverSettings: { ...base.serverSettings, audioCueSound: null }, phase: 'QUESTION_OPEN', displayClockRunning: true, mediaDurationSeconds: null,
    question: { ...base.question!, type: 'audio', playback: { startSeconds: 0, durationSeconds: 5, loop: { increaseSeconds: 2 } },
      visualizer: { enabled: false, style: 'spectrum' } } };
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(createElement(Media, { state: audioState, preview: true }), {
      createNodeMock: (node) => node.type === 'canvas' ? { getContext: () => null } : audio,
    }); });
    const element = view.root.findAllByType('audio').at(-1)!;
    await act(async () => { element.props.onLoadedMetadata(); });
    assert.equal(audio.plays, 1);
    assert.equal(audio.currentTime, audioState.mediaPositionSeconds);
    assert.equal(view.root.findAllByProps({ role: 'alert' }).length, 0);
    await act(async () => { view.unmount(); });

    const video = makeMedia();
    await act(async () => { view = create(createElement(Media, { state: { ...base, question: { ...base.question!, type: 'video' } }, preview: true }),
      { createNodeMock: () => video }); });
    const videoElement = view.root.findByType('video');
    await act(async () => { videoElement.props.onLoadedMetadata(); });
    assert.equal(video.plays, 1);
  } finally {
    if (view) await act(async () => { view.unmount(); });
    Object.assign(globalThis, { requestAnimationFrame: previousFrame, cancelAnimationFrame: previousCancel });
  }
});

test('tile display actually uncovers tiles in previews, during finishing, and after restart', async () => {
  const question = { ...base.question!, type: 'image' as const };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(createElement(Media, { state: { ...base, question, revealProgress: 0.25 }, preview: true })); });
  const uncovered = () => view.root.findAll((node) => node.props.className === 'uncovered').length;
  assert.equal(uncovered(), 1);
  await act(async () => { view.update(createElement(Media, { state: { ...base, question, revealProgress: 0.75 } })); });
  assert.equal(uncovered(), 3);
  await act(async () => { view.update(createElement(Media, { state: { ...base, question, mediaVersion: 1, revealProgress: 0 } })); });
  assert.equal(uncovered(), 0);
  await act(async () => { view.unmount(); });
});

test('image tile cover follows the contained image rather than letterbox space', () => {
  assert.deepEqual(containedImageRect(1600, 900, 800, 800), { left: 350, top: 0, width: 900, height: 900 });
  assert.deepEqual(containedImageRect(1600, 900, 1600, 900), { left: 0, top: 0, width: 1600, height: 900 });
  assert.equal(containedImageRect(0, 900, 800, 800), null);
});

test('timed phone lockout counts down locally and stays frozen during the buzzer result', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  let result: Snapshot | null = null;
  function Probe({ state }: { state: Snapshot }) {
    result = useAnimatedSnapshot(state, 1000, true);
    return null;
  }
  const locked: Snapshot = { ...base, phase: 'ANSWERING', clockRunning: false, displayClockRunning: false,
    lockedOutIds: ['player'], lockoutRemainingMs: { player: 2000 } };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(createElement(Probe, { state: locked })); });
  now = 2000;
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 70)); });
  assert.equal((result as unknown as Snapshot).lockoutRemainingMs.player, 1000);
  await act(async () => { view.update(createElement(Probe, { state: { ...locked, phase: 'BUZZ_RESULT' } })); });
  assert.equal((result as unknown as Snapshot).lockoutRemainingMs.player, 2000);
  await act(async () => { view.update(createElement(Probe, { state: locked })); });
  now = 3100;
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 70)); });
  assert.deepEqual((result as unknown as Snapshot).lockedOutIds, []);
  await act(async () => { view.unmount(); });
});
