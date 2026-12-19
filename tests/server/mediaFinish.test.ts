import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { BUZZ_CORRECT_ANSWER_MS, NEXT_ROUND_MS, START_COUNTDOWN_MS } from '../../src/shared/game.js';
import type { HostAction, Question, Quiz } from '../../src/shared/protocol.js';
import { GameEngine } from '../../src/server/engine.js';

const audio: Question = { id: 'one', type: 'audio', mode: 'buzzer', question: 'Listen', answer: 'SECRET', media: '/media/a.mp3' };
const image: Question = { id: 'one', type: 'image', mode: 'buzzer', question: 'Look', answer: 'SECRET', media: '/media/a.png',
  reveal: { effect: 'tiles', durationSeconds: 10, columns: 8, rows: 6, seed: 1 } };

test('typed video keeps playing after submissions close and stops at its clip end', () => {
  for (const closeEarly of [false, true]) {
    let time = 0;
    const question: Question = { id: 'one', type: 'video', mode: 'typed', fixedPoints: 250,
      timerSeconds: 5, question: 'Watch', answer: 'SECRET', media: '/media/video.mp4' };
    const game = new GameEngine({ id: 1, title: 'Video', questions: [question] }, () => time,
      undefined, { '/media/video.mp4': 8 });
    game.join({ name: 'Alice', avatarId: 'fox' });
    const send = (action: HostAction) => game.command({ id: randomUUID(), revision: game.revision, action });
    send({ type: 'start' });
    time += START_COUNTDOWN_MS;
    game.tick();
    time += closeEarly ? 3000 : 5200;
    if (closeEarly) send({ type: 'close' });
    else game.tick();
    assert.equal(game.snapshot().phase, 'QUESTION_CLOSED');
    assert.equal(game.snapshot().displayClockRunning, true);
    assert.equal(game.snapshot().clueElapsedMs, closeEarly ? 3000 : 5000);
    assert.equal(game.snapshot().mediaPositionSeconds, closeEarly ? 3 : 5.2);
    time += closeEarly ? 5000 : 2800;
    game.tick();
    assert.equal(game.snapshot().phase, 'QUESTION_CLOSED');
    assert.equal(game.snapshot().displayClockRunning, false);
    assert.equal(game.snapshot().mediaPositionSeconds, 8);
  }
});

test('an audio clue starts after its cue without losing any clue playback time', () => {
  let time = 0;
  const game = new GameEngine({ id: 1, title: 'Cue', questions: [audio] }, () => time,
    undefined, { '/media/a.mp3': 5 }, undefined, 0.8);
  const send = (action: HostAction) => game.command({ id: randomUUID(), revision: game.revision, action });
  send({ type: 'start' });
  time += START_COUNTDOWN_MS;
  game.tick();
  assert.equal(game.snapshot().mediaPositionSeconds, 0);
  time += 800;
  assert.equal(game.snapshot().mediaPositionSeconds, 0);
  time += 5000;
  assert.equal(game.snapshot().mediaPositionSeconds, 5);
});

test('buzzer video keeps playing after the independent buzzing deadline', () => {
  for (const closeEarly of [false, true]) {
    let time = 0;
    const question: Question = { id: 'one', type: 'video', mode: 'buzzer',
      timerSeconds: 5, question: 'Watch', answer: 'SECRET', media: '/media/video.mp4' };
    const game = new GameEngine({ id: 1, title: 'Video', questions: [question] }, () => time,
      undefined, { '/media/video.mp4': 8 });
    const player = game.join({ name: 'Alice', avatarId: 'fox' });
    const send = (action: HostAction) => game.command({ id: randomUUID(), revision: game.revision, action });
    send({ type: 'start' });
    time += START_COUNTDOWN_MS;
    game.tick();
    time += closeEarly ? 3000 : 5200;
    if (closeEarly) send({ type: 'close' });
    else game.tick();
    assert.equal(game.snapshot().phase, 'QUESTION_CLOSED');
    assert.equal(game.snapshot().clueElapsedMs, closeEarly ? 3000 : 5000);
    assert.equal(game.snapshot().mediaPositionSeconds, closeEarly ? 3 : 5.2);
    assert.equal(game.snapshot().displayClockRunning, true);
    assert.throws(() => game.buzz(player.id), /not open/);
    time += closeEarly ? 5000 : 2800;
    game.tick();
    assert.equal(game.snapshot().displayClockRunning, false);
    assert.equal(game.snapshot().mediaPositionSeconds, 8);
  }
});

function setup(question: Question, durations: Record<string, number> = {}, last = false) {
  let time = 0;
  const quiz: Quiz = { id: 1, title: 'Media', questions: [question, ...last ? [] : [
    { id: 'two', type: 'text' as const, mode: 'buzzer' as const, question: 'FUTURE CLUE', answer: 'FUTURE SECRET' },
  ]] };
  const game = new GameEngine(quiz, () => time, undefined, durations);
  const player = game.join({ name: 'Alice', avatarId: 'fox' });
  const send = (action: HostAction) => game.command({ id: randomUUID(), revision: game.revision, action });
  const advance = (ms: number) => { time += ms; };
  send({ type: 'start' }); advance(START_COUNTDOWN_MS); game.tick();
  return { game, player, send, advance };
}

test('a correct buzz reveals every tile immediately and undo restores the frozen image', () => {
  const { game, player, send, advance } = setup(image);
  advance(1000);
  game.buzz(player.id);
  assert.equal(game.snapshot().revealProgress, 0.1);
  send({ type: 'judge', correct: true });
  assert.equal(game.snapshot().revealProgress, 1);
  assert.equal(game.snapshot().clueElapsedMs, 1000);
  send({ type: 'undo' });
  assert.equal(game.snapshot().revealProgress, 0.1);
  send({ type: 'judge', correct: false });
  assert.equal(game.snapshot().revealProgress, 0.1);
});

test('type + buzz goes directly to typed review with the full picture', () => {
  const { game, player, send, advance } = setup({ ...image, mode: 'type-and-buzz', typingSeconds: 2, fixedPoints: 100, buzzPoints: 500 });
  advance(START_COUNTDOWN_MS); game.tick();
  game.submitAnswer(player.id, game.snapshot().questionInstanceId!, 'Guess');
  advance(2000);
  assert.equal(game.snapshot().revealProgress, 0.2);
  game.buzz(player.id);
  send({ type: 'judge', correct: true });
  assert.equal(game.snapshot().revealProgress, 1);
  advance(BUZZ_CORRECT_ANSWER_MS); game.tick();
  assert.equal(game.snapshot().phase, 'QUESTION_CLOSED');
  assert.equal(game.snapshot().revealProgress, 1);
});

test('only video and audio resume after the three-second correct result', () => {
  for (const [question, durations, remaining] of [
    [audio, { '/media/a.mp3': 8 }, 7000],
    [{ ...audio, type: 'video' as const }, { '/media/a.mp3': 8 }, 7000],
    [image, {}, 0],
    [{ ...audio, type: 'text' as const }, {}, 0],
  ] as const) {
    const s = setup(question, durations);
    s.advance(1000);
    s.game.buzz(s.player.id);
    s.send({ type: 'judge', correct: true });
    assert.equal(s.game.snapshot().phase, 'BUZZ_RESULT');
    assert.equal(s.game.snapshot().revealedAnswer, 'SECRET');
    assert.equal(s.game.snapshot().buzzResult?.remainingMs, BUZZ_CORRECT_ANSWER_MS);
    assert.equal(s.game.snapshot().mediaFinishRemainingMs, null);
    assert.equal(s.game.snapshot().displayClockRunning, false);
    assert.equal(s.player.score, 500);
    s.advance(BUZZ_CORRECT_ANSWER_MS - 1);
    s.game.tick();
    assert.equal(s.game.snapshot().phase, 'BUZZ_RESULT');
    s.advance(1);
    s.game.tick();
    assert.equal(s.game.snapshot().phase, remaining ? 'MEDIA_FINISH' : 'NEXT_ROUND');
    assert.equal(s.game.snapshot().revealedAnswer, null);
    if (remaining) {
      assert.equal(s.game.snapshot().mediaFinishRemainingMs, remaining);
      assert.equal(s.game.snapshot().mediaPositionSeconds, 1);
      assert.equal(s.game.snapshot().displayClockRunning, true);
      s.advance(remaining);
      s.game.tick();
    }
    assert.equal(s.game.snapshot().phase, 'NEXT_ROUND');
    assert.equal(s.game.snapshot().nextRoundCountdownMs, NEXT_ROUND_MS);
  }
});

test('unknown video duration waits for host skip after the three-second answer pause', () => {
  const s = setup({ ...audio, type: 'video' }, {});
  s.game.buzz(s.player.id);
  s.send({ type: 'judge', correct: true });
  s.advance(BUZZ_CORRECT_ANSWER_MS);
  s.game.tick();
  assert.equal(s.game.snapshot().phase, 'MEDIA_FINISH');
  assert.equal(s.game.snapshot().mediaFinishNeedsSkip, true);
  s.send({ type: 'skipMedia' });
  assert.equal(s.game.snapshot().phase, 'NEXT_ROUND');
});

test('correct buzzer answer on the last question finishes after playback', () => {
  const s = setup(audio, { '/media/a.mp3': 5 }, true);
  s.game.buzz(s.player.id);
  s.send({ type: 'judge', correct: true });
  s.advance(BUZZ_CORRECT_ANSWER_MS);
  s.game.tick();
  assert.equal(s.game.snapshot().phase, 'MEDIA_FINISH');
  s.advance(5000);
  s.game.tick();
  assert.equal(s.game.snapshot().phase, 'GAME_FINISHED');
  assert.equal(s.game.snapshot().nextRoundCountdownMs, null);
});

test('undo during or after the correct answer hold restores the frozen ruling', () => {
  for (const after of [false, true]) {
    const s = setup(audio, { '/media/a.mp3': 8 });
    s.advance(2000);
    s.game.buzz(s.player.id);
    s.send({ type: 'judge', correct: true });
    if (after) { s.advance(BUZZ_CORRECT_ANSWER_MS); s.game.tick(); }
    s.send({ type: 'undo' });
    assert.equal(s.game.snapshot().phase, 'ANSWERING');
    assert.equal(s.game.snapshot().revealedAnswer, null);
    assert.equal(s.game.snapshot().clueElapsedMs, 2000);
    assert.equal(s.player.score, 0);
    s.advance(10000); s.game.tick();
    assert.equal(s.game.snapshot().phase, 'ANSWERING');
  }
});

test('progressive audio pauses and finishes its current loop after a correct answer', () => {
  const question: Question = { ...audio, timerSeconds: 60,
    playback: { startSeconds: 15, durationSeconds: 8, loop: { increaseSeconds: 2 } } };
  const s = setup(question, { '/media/a.mp3': 27 });
  s.advance(9000);
  s.send({ type: 'pause' });
  s.advance(10000);
  assert.equal(s.game.snapshot().mediaPositionSeconds, 24);
  s.send({ type: 'resume' });
  s.game.buzz(s.player.id);
  s.send({ type: 'judge', correct: true });
  s.advance(BUZZ_CORRECT_ANSWER_MS);
  s.game.tick();
  assert.equal(s.game.snapshot().phase, 'MEDIA_FINISH');
  assert.equal(s.game.snapshot().mediaFinishRemainingMs, 9000);
  assert.equal(s.game.snapshot().mediaDurationSeconds, 27);
  s.advance(8999); s.game.tick();
  assert.equal(s.game.snapshot().phase, 'MEDIA_FINISH');
  s.advance(1); s.game.tick();
  assert.equal(s.game.snapshot().phase, 'NEXT_ROUND');
});

test('looping audio closes at the current iteration boundary, supports restart and needs readable media', () => {
  const question: Question = { ...audio, timerSeconds: 60,
    playback: { startSeconds: 15, durationSeconds: 8, loop: { increaseSeconds: 2 } } };
  const s = setup(question, { '/media/a.mp3': 27 });
  s.advance(9000);
  s.send({ type: 'restartMedia' });
  assert.equal(s.game.snapshot().mediaPositionSeconds, 15);
  s.advance(4000);
  s.send({ type: 'close' });
  assert.equal(s.game.snapshot().mediaFinishRemainingMs, 4000);
  s.advance(4000); s.game.tick();
  assert.equal(s.game.snapshot().phase, 'QUESTION_CLOSED');
  assert.equal(s.game.snapshot().displayClockRunning, false);
  for (const durations of [{}, { '/media/a.mp3': 15 }]) {
    const game = new GameEngine({ id: 1, title: 'Bad media', questions: [question] }, () => 0, undefined, durations);
    assert.throws(() => game.command({ id: randomUUID(), revision: game.revision, action: { type: 'start' } }), /Cannot loop audio/);
    assert.equal(game.snapshot().phase, 'LOBBY');
  }
});

test('non-looping audio duration retains the existing clip-finish behavior', () => {
  const s = setup({ ...audio, playback: { startSeconds: 3, durationSeconds: 4 } }, { '/media/a.mp3': 20 });
  s.advance(1000);
  s.game.buzz(s.player.id); s.send({ type: 'judge', correct: true });
  s.advance(BUZZ_CORRECT_ANSWER_MS); s.game.tick();
  assert.equal(s.game.snapshot().mediaFinishRemainingMs, 3000);
});

test('a correct buzz exactly at a loop boundary does not play an extra repeat', () => {
  const s = setup({ ...audio, timerSeconds: 60,
    playback: { startSeconds: 15, durationSeconds: 8, loop: { increaseSeconds: 2 } } }, { '/media/a.mp3': 27 });
  s.advance(18000);
  s.game.buzz(s.player.id); s.send({ type: 'judge', correct: true });
  s.advance(BUZZ_CORRECT_ANSWER_MS); s.game.tick();
  assert.equal(s.game.snapshot().phase, 'NEXT_ROUND');
});

test('typed audio completes its current repeat after submissions close', () => {
  const s = setup({ ...audio, mode: 'typed', fixedPoints: 250, timerSeconds: 60,
    playback: { startSeconds: 15, durationSeconds: 8, loop: { increaseSeconds: 2 } } }, { '/media/a.mp3': 27 });
  s.advance(9000); s.send({ type: 'close' });
  assert.equal(s.game.snapshot().phase, 'QUESTION_CLOSED');
  assert.equal(s.game.snapshot().mediaFinishRemainingMs, 9000);
  s.advance(9000); s.game.tick();
  assert.equal(s.game.snapshot().displayClockRunning, false);
  assert.equal(s.game.snapshot().phase, 'QUESTION_CLOSED');
});
