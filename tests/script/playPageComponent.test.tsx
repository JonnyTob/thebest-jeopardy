import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { GameEngine } from '../../src/server/engine.js';
import type { Snapshot } from '../../src/shared/protocol.js';
import type { Session } from '../../src/client/session.js';

const previousDocument = globalThis.document;
Object.assign(globalThis, { document: { getElementById: () => ({ textContent: '{}' }) } });
const { SessionContext } = await import('../../src/client/session.js');
const { PlayPage } = await import('../../src/client/pages/PlayPage.js');
Object.assign(globalThis, { document: previousDocument });

const game = new GameEngine({ id: 1, title: 'Phone test', questions: [
  { id: 'one', type: 'text', mode: 'buzzer', question: 'Clue', answer: 'Answer' },
] });
const player = game.join({ name: 'Alice', avatarId: 'fox' });
const base: Snapshot = { ...game.snapshot(), phase: 'QUESTION_OPEN',
  question: { id: 'one', type: 'text', mode: 'buzzer', question: 'Clue' }, questionIndex: 0 };

function makeSession(state: Snapshot): Session {
  return { state, playerId: player.id, receivedAt: performance.now(), connected: true,
    pending: false, error: null, clearError: () => {}, command: async () => true,
    join: async () => true, buzz: async () => true, submitAnswer: async () => true };
}

function wrapped(session: Session) {
  return createElement(MemoryRouter, null,
    createElement(SessionContext.Provider, { value: session }, createElement(PlayPage)));
}

test('phone shows the buzzer only for a current explicit buzzer question', async () => {
  let view!: ReactTestRenderer;
  await act(async () => { view = create(wrapped(makeSession(base))); });
  try {
    assert.equal(view.root.findAllByProps({ className: 'buzz-button' }).length, 1);
    const typed = { ...base, question: { ...base.question!, mode: 'typed' as const, fixedPoints: 250, timerSeconds: 30 } };
    const hiddenStates: Snapshot[] = [
      { ...base, question: null },
      ...(['LOBBY', 'STARTING', 'NEXT_ROUND', 'GAME_FINISHED'] as const).map((phase) => ({ ...base, phase })),
      ...(['QUESTION_OPEN', 'QUESTION_CLOSED', 'REVIEW', 'REVIEW_GROUP', 'NEXT_ROUND', 'GAME_FINISHED'] as const)
        .map((phase) => ({ ...typed, phase })),
    ];
    for (const state of hiddenStates) {
      await act(async () => { view.update(wrapped(makeSession(state))); });
      assert.equal(view.root.findAllByProps({ className: 'buzz-button' }).length, 0, `${state.phase}/${state.question?.mode}`);
      assert.doesNotMatch(JSON.stringify(view.toJSON()), /Correct \+points/);
    }
  } finally {
    await act(async () => { view.unmount(); });
  }
});

test('phone enables buzzing only for eligible connected players and preserves answering feedback', async () => {
  let buzzes = 0;
  const session = { ...makeSession(base), buzz: async () => { buzzes++; return true; } };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(wrapped(session)); });
  const button = () => view.root.findByProps({ className: 'buzz-button' });
  try {
    assert.equal(button().props.disabled, false);
    await act(async () => { button().props.onClick(); });
    assert.equal(buzzes, 1);
    for (const next of [
      { ...session, connected: false },
      { ...session, pending: true },
      { ...session, state: { ...base, paused: true } },
      { ...session, state: { ...base, lockedOutIds: [player.id] } },
      ...(['ANSWERING', 'BUZZ_RESULT', 'MEDIA_FINISH', 'QUESTION_CLOSED', 'ANSWER_REVEALED'] as const)
        .map((phase) => ({ ...session, state: { ...base, phase } })),
    ]) {
      await act(async () => { view.update(wrapped(next)); });
      assert.equal(button().props.disabled, true);
    }
    await act(async () => {
      view.update(wrapped({ ...session, state: { ...base, phase: 'ANSWERING', activePlayerId: player.id, pointsAtBuzz: 500 } }));
    });
    assert.equal(view.root.findAllByProps({ className: 'buzzer-card is-answering' }).length, 1);
    assert.equal(button().findByType('span').children.join(''), 'FIRST!');
    await act(async () => { view.update(wrapped(session)); });
    assert.equal(button().props.disabled, false);
  } finally {
    await act(async () => { view.unmount(); });
  }
});

test('type + buzz keeps typing open until the first buzz and enables buzzing after the typing window', async () => {
  const combined: Snapshot = { ...base, submissionsClosed: false, clueElapsedMs: 0,
    question: { ...base.question!, mode: 'type-and-buzz', fixedPoints: 100, buzzPoints: 500, typingSeconds: 10 } };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(wrapped(makeSession(combined))); });
  try {
    assert.equal(view.root.findByProps({ className: 'buzz-button' }).props.disabled, true);
    assert.equal(view.root.findAllByProps({ autoComplete: 'off' }).length, 1);
    const submitted = { ...combined, mySubmitted: true };
    await act(async () => { view.update(wrapped(makeSession({ ...submitted, clueElapsedMs: 9999 }))); });
    assert.equal(view.root.findByProps({ className: 'buzz-button' }).props.disabled, true);
    assert.ok(view.root.findAllByType('p').some(p => p.children.join('') === 'Buzzing opens in 1s.'));
    await act(async () => { view.update(wrapped(makeSession({ ...submitted, clueElapsedMs: 10000 }))); });
    assert.ok(view.root.findAllByType('h2').some(heading => heading.children.join('') === 'Buzz open'));
    assert.equal(view.root.findByProps({ className: 'buzz-button' }).props.disabled, false);
    await act(async () => { view.update(wrapped(makeSession({ ...combined, clueElapsedMs: 10000 }))); });
    assert.equal(view.root.findByProps({ className: 'buzz-button' }).props.disabled, false);
    assert.equal(view.root.findAllByProps({ autoComplete: 'off' }).length, 1);
    await act(async () => { view.update(wrapped(makeSession({ ...combined, clueElapsedMs: 11000, submissionsClosed: true }))); });
    assert.equal(view.root.findByProps({ className: 'buzz-button' }).props.disabled, false);
    assert.equal(view.root.findAllByProps({ autoComplete: 'off' }).length, 0);
  } finally { await act(async () => { view.unmount(); }); }
});

test('phone displays its rank and player count from a compact snapshot', async () => {
  const compact = { ...base, players: [player], playerCount: 300, playerRank: 42 };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(wrapped(makeSession(compact))); });
  try {
    assert.equal(view.root.findByProps({ className: 'personal-score' }).findByType('span').children.join(''), 'RANK 42 OF 300');
  } finally { await act(async () => { view.unmount(); }); }
});

test('phone hides rank when the game is finished', async () => {
  const final = { ...base, phase: 'GAME_FINISHED' as const, playerRank: 1, playerCount: 3 };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(wrapped(makeSession(final))); });
  try { assert.doesNotMatch(JSON.stringify(view.toJSON()), /RANK|champion|winner/i); }
  finally { await act(async () => { view.unmount(); }); }
});
