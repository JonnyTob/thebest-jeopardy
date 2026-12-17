import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import type { QuizArchive } from '../../src/shared/quizArchive.js';
import { toRuntimeQuiz } from '../../src/shared/quizArchive.js';
import { GameEngine } from '../../src/server/engine.js';
import { serverSettingsSchema } from '../../src/shared/protocol.js';

const previousDocument = globalThis.document;
Object.assign(globalThis, { document: { getElementById: () => ({ textContent: '{}' }) } });
const { QuizEditor } = await import('../../src/client/components/QuizEditor.js');
const { QuestionPreview, previewSnapshot } = await import('../../src/client/components/QuestionPreview.js');
const { DisplayScreen } = await import('../../src/client/pages/DisplayPage.js');
const { SessionContext } = await import('../../src/client/session.js');
Object.assign(globalThis, { document: previousDocument });

test('editor handles drafts, validation, question IDs, reordering and conflict feedback', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const listeners = new Map<string, EventListener>();
  const archive: QuizArchive = { schemaVersion: 1, quiz: { id: 42, title: 'Quiz' }, questions: [{
    id: 'c1283d6f-bdd5-4d28-99c1-f2b344406394', type: 'text', mode: 'buzzer', question: 'First', answer: 'Answer',
  }] };
  const saves: QuizArchive[] = [];
  let conflict = false;
  Object.assign(globalThis, { window: {
    addEventListener: (name: string, callback: EventListener) => listeners.set(name, callback),
    removeEventListener: (name: string) => listeners.delete(name),
    confirm: () => true,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  }, fetch: async (url: string, init?: RequestInit) => {
    if (url.endsWith('/media')) return Response.json({ files: [], loadedReferences: [] });
    if (init?.method === 'PUT') {
      saves.push(JSON.parse(String(init.body)).archive);
      return conflict ? Response.json({ error: 'The quiz file changed.' }, { status: 409 }) : Response.json({ revision: 'new' });
    }
    return Response.json({ archive, revision: 'original' });
  } });
  let dirty = false;
  let view!: ReactTestRenderer;
  try {
    const gameState = new GameEngine(toRuntimeQuiz(archive)).snapshot(true);
    await act(async () => { view = create(createElement(MemoryRouter, null, createElement(QuizEditor, {
      passcode: 'host', gameState, onDirtyChange: (value) => { dirty = value; },
    })), { createNodeMock: (element) => element.type === 'dialog'
      ? { open: true, showModal() {}, close() {} } : null }); });
    const button = (text: string) => view.root.findAllByType('button').find((item) => item.children.join('') === text)!;
    const field = (text: string, type: 'input' | 'textarea' | 'select') => view.root.findAllByType('label')
      .find((label) => label.children[0] === text)!.findByType(type);
    const modes = () => view.root.findByProps({ className: 'editor-list' }).findAllByType('button')
      .map((item) => item.findAllByType('span')[1].children.join(''));
    assert.deepEqual(modes(), ['Buzz']);
    assert.equal(dirty, false);
    assert.equal(field('Starting points', 'input').props.value, gameState.settings.startPoints);
    assert.equal(field('Minimum points', 'input').props.value, gameState.settings.minimumPoints);
    assert.doesNotMatch(JSON.stringify(view.toJSON()), /Set points for this question/);
    await act(async () => { button('Preview question').props.onClick(); });
    assert.equal(view.root.findByType(QuestionPreview).props.preview.question.pointDecay, undefined);
    await act(async () => { button('Close preview').props.onClick(); });
    await act(async () => { field('Starting points', 'input').props.onChange({ target: { value: '850' } }); });
    await act(async () => { button('Preview question').props.onClick(); });
    assert.deepEqual(view.root.findByType(QuestionPreview).props.preview.question.pointDecay, {
      startPoints: 850, minimumPoints: gameState.settings.minimumPoints, dropPoints: gameState.settings.dropPoints,
      dropEverySeconds: gameState.settings.dropEverySeconds, pointDecayDelaySeconds: gameState.settings.pointDecayDelaySeconds,
    });
    await act(async () => { button('Close preview').props.onClick(); });
    await act(async () => { field('Mode', 'select').props.onChange({ target: { value: 'type-and-buzz' } }); });
    assert.deepEqual(modes(), ['Type + buzz']);
    assert.equal(field('Typed answer points', 'input').props.value, 100);
    assert.equal(field('Buzzer points for a correct answer', 'input').props.value, 500);
    assert.equal(field('Initial typing window (seconds)', 'input').props.value, 10);
    await act(async () => { field('Point type', 'select').props.onChange({ target: { value: 'decay' } }); });
    assert.equal(field('Starting points', 'input').props.value, gameState.settings.startPoints);
    await act(async () => { field('Starting points', 'input').props.onChange({ target: { value: '900' } }); });
    await act(async () => { button('Preview question').props.onClick(); });
    assert.equal(view.root.findByType(QuestionPreview).props.preview.question.pointDecay.startPoints, 900);
    await act(async () => { button('Close preview').props.onClick(); });
    await act(async () => { field('Point type', 'select').props.onChange({ target: { value: 'fixed' } }); });
    assert.equal(field('Buzzer points for a correct answer', 'input').props.value, 500);
    await act(async () => { field('Mode', 'select').props.onChange({ target: { value: 'buzzer' } }); });
    await act(async () => { field('Point type', 'select').props.onChange({ target: { value: 'fixed' } }); });
    assert.equal(field('Buzzer points for a correct answer', 'input').props.value, 500);
    await act(async () => { field('Point type', 'select').props.onChange({ target: { value: 'decay' } }); });
    assert.equal(field('Starting points', 'input').props.value, gameState.settings.startPoints);
    assert.equal(field('Question', 'textarea').props.rows, 1);
    assert.equal(field('Answer', 'textarea').props.rows, 1);
    assert.equal(field('Clue text (optional)', 'textarea').props.rows, 1);
    const heading = view.root.findByProps({ className: 'editor-question-heading' });
    assert.equal(heading.findByType('h2').children.join(''), 'Question 1');
    assert.equal(heading.findByType('button').children.join(''), 'Preview question');
    assert.match(heading.findByType('button').props.className, /\bprimary\b/);
    assert.equal(view.root.findAllByType('button').filter((item) => item.children.join('') === 'Preview question').length, 1);
    const enabled = () => view.root.findByProps({ className: 'editor-question-enabled' }).findByType('input');
    const optedOut = () => view.root.findAllByProps({ className: 'editor-question-disabled' });
    assert.equal(enabled().props.checked, true);
    assert.equal(optedOut().length, 0);
    await act(async () => { enabled().props.onChange({ target: { checked: false } }); });
    assert.equal(dirty, true);
    assert.equal(enabled().props.checked, false);
    assert.equal(optedOut().length, 1);
    await act(async () => { button('Duplicate').props.onClick(); });
    assert.equal(dirty, true);
    assert.deepEqual(modes(), ['Buzz', 'Buzz']);
    assert.equal(enabled().props.checked, false);
    assert.equal(optedOut().length, 2);
    await act(async () => { enabled().props.onChange({ target: { checked: true } }); });
    assert.equal(optedOut().length, 1);
    await act(async () => { button('Move up').props.onClick(); });
    await act(async () => { field('Question', 'textarea').props.onChange({ target: { value: '' } }); });
    await act(async () => { button('Preview question').props.onClick(); });
    assert.equal(view.root.findByType(QuestionPreview).props.preview.question.question, 'Preview question');
    await act(async () => { button('Close preview').props.onClick(); });
    await act(async () => { button('Save quiz').props.onClick(); });
    assert.match(JSON.stringify(view.toJSON()), /questions.0.question/);
    assert.equal(saves.length, 0);
    await act(async () => { field('Question', 'textarea').props.onChange({ target: { value: 'Copy' } }); });
    await act(async () => { field('Mode', 'select').props.onChange({ target: { value: 'typed' } }); });
    assert.deepEqual(modes(), ['Typed', 'Buzz']);
    await act(async () => { field('Answer', 'textarea').props.onChange({ target: { value: '' } }); });
    await act(async () => { button('Preview question').props.onClick(); });
    assert.equal(view.root.findAllByType(QuestionPreview).length, 1);
    assert.equal(view.root.findAllByType('dialog').length, 1);
    assert.equal(view.root.findByType(QuestionPreview).props.preview.question.question, 'Copy');
    assert.equal(view.root.findByType('iframe').props.title, 'TV question preview');
    await act(async () => { field('Question', 'textarea').props.onChange({ target: { value: 'Changed' } }); });
    assert.equal(view.root.findByType(QuestionPreview).props.preview.question.question, 'Copy');
    await act(async () => { button('Refresh preview').props.onClick(); });
    assert.equal(view.root.findByType(QuestionPreview).props.preview.question.question, 'Changed');
    assert.equal(view.root.findByType(QuestionPreview).props.generation, 2);
    await act(async () => { field('Question', 'textarea').props.onChange({ target: { value: '' } }); });
    await act(async () => { button('Refresh preview').props.onClick(); });
    assert.equal(view.root.findByType(QuestionPreview).props.preview.question.question, 'Preview question');
    assert.equal(view.root.findByType(QuestionPreview).props.error, '');
    let prevented = false;
    await act(async () => { view.root.findByType('dialog').props.onCancel({ preventDefault: () => { prevented = true; } }); });
    assert.equal(prevented, true);
    assert.equal(view.root.findAllByType(QuestionPreview).length, 0);
    await act(async () => { field('Question', 'textarea').props.onChange({ target: { value: 'Copy' } }); });
    await act(async () => { button('Preview question').props.onClick(); });
    await act(async () => { button('Close preview').props.onClick(); });
    assert.equal(view.root.findAllByType(QuestionPreview).length, 0);
    await act(async () => { field('Answer', 'textarea').props.onChange({ target: { value: 'Answer' } }); });
    await act(async () => { button('Save quiz').props.onClick(); });
    const saved = saves[0];
    assert.ok(saved);
    assert.equal(saved.questions[0].question, 'Copy');
    assert.notEqual(saved.questions[0].id, archive.questions[0].id);
    assert.equal(saved.questions[1].id, archive.questions[0].id);
    assert.equal(saved.questions[0].mode, 'typed');
    assert.equal(saved.questions[0].timerSeconds, undefined);
    assert.equal(saved.questions[0].enabled, true);
    assert.equal(saved.questions[1].enabled, false);
    assert.equal(dirty, false);
    await act(async () => { button('Add question').props.onClick(); });
    assert.equal(enabled().props.checked, true);
    await act(async () => { button('Delete question').props.onClick(); });
    assert.equal(dirty, false);
    await act(async () => { view.root.findByProps({ className: 'editor-list' }).findAllByType('button')[1].props.onClick(); });
    assert.equal(enabled().props.checked, false);
    await act(async () => { button('Preview question').props.onClick(); });
    assert.equal(view.root.findByType(QuestionPreview).props.preview.question.enabled, false);
    await act(async () => { button('Close preview').props.onClick(); });
    conflict = true;
    await act(async () => { field('Answer', 'textarea').props.onChange({ target: { value: 'New answer' } }); });
    await act(async () => { button('Save quiz').props.onClick(); });
    assert.equal(dirty, true);
    assert.match(JSON.stringify(view.toJSON()), /quiz file changed/);
    let warned = false;
    listeners.get('beforeunload')?.({ preventDefault: () => { warned = true; } } as Event);
    assert.equal(warned, true);
  } finally {
    if (view) await act(async () => { view.unmount(); });
    Object.assign(globalThis, { fetch: originalFetch, window: originalWindow });
  }
});

test('question fields stay grouped and ordered across modes and clue types', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const archive: QuizArchive = { schemaVersion: 1, quiz: { id: 42, title: 'Quiz' }, questions: [{
    id: 'c1283d6f-bdd5-4d28-99c1-f2b344406394', type: 'text', mode: 'buzzer',
    question: 'Question', answer: 'Answer', keyword: 'Keyword', timerSeconds: 30,
  }] };
  Object.assign(globalThis, { window: { addEventListener() {}, removeEventListener() {} },
    fetch: async (url: string) => url.endsWith('/media')
      ? Response.json({ files: [], loadedReferences: [] })
      : Response.json({ archive, revision: 'original' }) });
  let view!: ReactTestRenderer;
  try {
    const gameState = new GameEngine(toRuntimeQuiz(archive)).snapshot(true);
    await act(async () => { view = create(createElement(MemoryRouter, null, createElement(QuizEditor, {
      passcode: 'host', gameState, onDirtyChange() {},
    }))); });
    const field = (name: string) => view.root.findAllByType('label').find((label) => label.children[0] === name)!;
    const select = (name: string, value: string) => act(async () => {
      field(name).findByType('select').props.onChange({ target: { value } });
    });
    const sections = () => view.root.findByProps({ className: 'editor-fields' }).findAllByType('section');
    const section = (id: string) => sections().find((item) => item.props['aria-labelledby'] === id)!;
    const labels = (id: string) => section(id).findAllByType('label')
      .map((label) => label.children.filter((child): child is string => typeof child === 'string').join('').trim());

    for (const mode of ['buzzer', 'typed', 'type-and-buzz']) {
      await select('Mode', mode);
      for (const type of ['text', 'image', 'audio', 'video']) {
        await select('Clue type', type);
        assert.deepEqual(sections().map((item) => item.props['aria-labelledby']),
          ['editor-question-details', 'editor-clue', 'editor-timing', 'editor-scoring']);
        assert.equal(section('editor-clue').parent, section('editor-question-details'));
        assert.equal(section('editor-clue').findByType('h4').children.join(''), 'Clue content and playback');
        assert.deepEqual(labels('editor-question-details').slice(0, 6),
          ['Mode', 'Include question in quiz', 'Question', 'Answer', 'Keyword (optional)', 'Clue type']);
        assert.equal(labels('editor-clue')[0], 'Clue type');
        assert.deepEqual(labels('editor-timing'), mode === 'type-and-buzz'
          ? ['Buzzer countdown (seconds) (optional)', 'Initial typing window (seconds)']
          : ['Timer countdown (seconds) (optional)']);
        assert.equal(field('Question').findByType('textarea').props.value, 'Question');
        assert.equal(field('Answer').findByType('textarea').props.value, 'Answer');
        assert.equal(field('Keyword (optional)').findByType('input').props.value, 'Keyword');
        assert.equal(field(mode === 'type-and-buzz' ? 'Buzzer countdown (seconds) (optional)' : 'Timer countdown (seconds) (optional)')
          .findByType('input').props.value, 30);

        assert.ok(labels('editor-scoring').includes('Point type'));
        assert.equal(labels('editor-scoring').includes('Typed answer points'), mode === 'type-and-buzz');
        assert.equal(section('editor-clue').findAllByProps({ className: 'editor-media-field' }).length, type === 'text' ? 0 : 1);
        assert.equal(labels('editor-clue').includes('Clue text (optional)'), type === 'text');
        assert.equal(labels('editor-clue').includes('Reveal effect (optional)'), type === 'image');
        assert.equal(labels('editor-clue').includes('Playback start (seconds) (optional)'), type === 'audio' || type === 'video');
        assert.equal(labels('editor-clue').includes('Playback duration (seconds) (optional)'), type === 'audio');
        assert.equal(labels('editor-clue').includes('Loop audio'), type === 'audio');
        assert.equal(labels('editor-clue').includes('Show audio visualizer (optional)'), type === 'audio');
        assert.equal(labels('editor-clue').includes('Playback end (seconds) (optional)'), type === 'video');

        if (type === 'image') {
          await select('Reveal effect (optional)', 'tiles');
          assert.ok(labels('editor-clue').includes('Tile columns (optional)'));
          assert.ok(labels('editor-clue').includes('Tile rows (optional)'));
        }
        if (type === 'audio') {
          const loop = section('editor-clue').findAllByType('label').find((label) => label.children.includes(' Loop audio'))!;
          await act(async () => { loop.findByType('input').props.onChange({ target: { checked: true } }); });
          assert.ok(labels('editor-clue').includes('Increase per loop (seconds)'));
        }
        for (const points of ['fixed', 'decay']) {
          await select('Point type', points);
          assert.equal(labels('editor-scoring').includes('Starting points'), points === 'decay');
          assert.equal(labels('editor-scoring').includes('Fixed points'), points === 'fixed' && mode === 'typed');
          assert.equal(labels('editor-scoring').includes('Buzzer points for a correct answer'), points === 'fixed' && mode !== 'typed');
        }
      }
    }
  } finally {
    if (view) await act(async () => { view.unmount(); });
    Object.assign(globalThis, { fetch: originalFetch, window: originalWindow });
  }
});

test('changing clue types does not prompt and clears only incompatible fields', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const archive: QuizArchive = { schemaVersion: 1, quiz: { id: 42, title: 'Quiz' }, questions: [{
    id: 'c1283d6f-bdd5-4d28-99c1-f2b344406394', type: 'audio', mode: 'buzzer',
    question: 'First', answer: 'Answer', media: 'media/music.mp3',
    playback: { startSeconds: 3, endSeconds: 7 }, visualizer: { enabled: true, style: 'spectrum' },
  }] };
  const saves: QuizArchive[] = [];
  let confirmations = 0;
  Object.assign(globalThis, { window: {
    addEventListener() {}, removeEventListener() {}, confirm: () => { confirmations++; return false; },
  }, fetch: async (url: string, init?: RequestInit) => {
    if (url.endsWith('/media')) return Response.json({ files: ['media/music.mp3'], loadedReferences: [] });
    if (init?.method === 'PUT') {
      saves.push((JSON.parse(String(init.body)) as { archive: QuizArchive }).archive);
      return Response.json({ revision: 'new' });
    }
    return Response.json({ archive, revision: 'original' });
  } });
  let view!: ReactTestRenderer;
  try {
    const gameState = new GameEngine(toRuntimeQuiz(archive)).snapshot(true);
    await act(async () => { view = create(createElement(MemoryRouter, null, createElement(QuizEditor, {
      passcode: 'host', gameState, onDirtyChange() {},
    }))); });
    const field = (text: string, type: 'textarea' | 'select') => view.root.findAllByType('label')
      .find((label) => label.children[0] === text)!.findByType(type);
    const button = (text: string) => view.root.findAllByType('button').find((item) => item.children.join('') === text)!;
    await act(async () => { field('Clue type', 'select').props.onChange({ target: { value: 'video' } }); });
    await act(async () => { button('Save quiz').props.onClick(); });
    assert.equal(saves[0].questions[0].type, 'video');
    assert.equal(saves[0].questions[0].media, 'media/music.mp3');
    assert.deepEqual(saves[0].questions[0].playback, { startSeconds: 3, endSeconds: 7 });
    assert.equal(saves[0].questions[0].visualizer, undefined);
    await act(async () => { field('Clue type', 'select').props.onChange({ target: { value: 'text' } }); });
    await act(async () => { button('Save quiz').props.onClick(); });
    assert.equal(saves[1].questions[0].type, 'text');
    assert.equal(saves[1].questions[0].media, undefined);
    assert.equal(saves[1].questions[0].playback, undefined);
    await act(async () => { field('Clue text (optional)', 'textarea').props.onChange({ target: { value: 'Clue text' } }); });
    await act(async () => { field('Clue type', 'select').props.onChange({ target: { value: 'image' } }); });
    await act(async () => { field('Clue type', 'select').props.onChange({ target: { value: 'text' } }); });
    assert.equal(field('Clue text (optional)', 'textarea').props.value, '');
    assert.equal(confirmations, 0);
  } finally {
    if (view) await act(async () => { view.unmount(); });
    Object.assign(globalThis, { fetch: originalFetch, window: originalWindow });
  }
});

test('audio editor converts legacy end to duration and saves progressive loop settings', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const archive: QuizArchive = { schemaVersion: 1, quiz: { id: 42, title: 'Quiz' }, questions: [{
    id: 'c1283d6f-bdd5-4d28-99c1-f2b344406394', type: 'audio', mode: 'buzzer',
    question: 'Listen', answer: 'Answer', media: 'media/music.mp3', playback: { startSeconds: 3, endSeconds: 7 },
  }] };
  const saves: QuizArchive[] = [];
  Object.assign(globalThis, { window: { addEventListener() {}, removeEventListener() {} },
    fetch: async (url: string, init?: RequestInit) => {
      if (url.endsWith('/media')) return Response.json({ files: ['media/music.mp3'], loadedReferences: [] });
      if (init?.method === 'PUT') {
        saves.push((JSON.parse(String(init.body)) as { archive: QuizArchive }).archive);
        return Response.json({ revision: 'new' });
      }
      return Response.json({ archive, revision: 'original' });
    } });
  let view!: ReactTestRenderer;
  try {
    const gameState = new GameEngine(toRuntimeQuiz(archive)).snapshot(true);
    await act(async () => { view = create(createElement(MemoryRouter, null, createElement(QuizEditor, {
      passcode: 'host', gameState, onDirtyChange() {},
    }))); });
    const field = (text: string) => view.root.findAllByType('label')
      .find((label) => label.children[0] === text)!.findByType('input');
    assert.equal(field('Playback duration (seconds) (optional)').props.value, 4);
    const loop = view.root.findAllByType('input').find((input) =>
      input.props.type === 'checkbox' && input.parent?.children.includes(' Loop audio'))!;
    await act(async () => { loop.props.onChange({ target: { checked: true } }); });
    await act(async () => { field('Increase per loop (seconds)').props.onChange({ target: { value: '2' } }); });
    await act(async () => { view.root.findAllByType('button').find((button) => button.children.join('') === 'Save quiz')!.props.onClick(); });
    assert.deepEqual(saves[0].questions[0].playback, { startSeconds: 3, durationSeconds: 4, loop: { increaseSeconds: 2 } });
  } finally {
    if (view) await act(async () => { view.unmount(); });
    Object.assign(globalThis, { fetch: originalFetch, window: originalWindow });
  }
});

test('media picker and library search, page, preview, upload and protect references', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const archive: QuizArchive = { schemaVersion: 1, quiz: { id: 42, title: 'Quiz', coverImage: 'media/missing.png' }, questions: [{
    id: 'c1283d6f-bdd5-4d28-99c1-f2b344406394', type: 'image', mode: 'buzzer',
    question: 'First', answer: 'Answer', media: 'media/image-00.png',
  }] };
  const files = [...Array.from({ length: 25 }, (_, index) => `media/image-${String(index).padStart(2, '0')}.png`),
    'media/music.mp3', 'media/clip.mp4', 'media/misc.txt'].sort();
  const deletes: string[] = [];
  const saves: QuizArchive[] = [];
  let dirty = false;
  Object.assign(globalThis, { window: {
    addEventListener() {}, removeEventListener() {}, confirm: () => true,
  }, fetch: async (url: string, init?: RequestInit) => {
    if (url.endsWith('/media') && init?.method === 'POST') {
      const name = decodeURIComponent(new Headers(init.headers).get('x-file-name') ?? '');
      return name.endsWith('.svg') ? Response.json({ error: 'Unsupported upload.' }, { status: 400 })
        : Response.json({ file: `media/uploaded-${name}` }, { status: 201 });
    }
    if (url.endsWith('/media') && init?.method === 'DELETE') {
      const file = (JSON.parse(String(init.body)) as { file: string }).file;
      deletes.push(file);
      return file === 'media/image-00.png'
        ? Response.json({ error: 'Referenced by the saved or currently loaded quiz.' }, { status: 409 })
        : Response.json({ ok: true });
    }
    if (url.endsWith('/media')) return Response.json({ files, loadedReferences: [
      { file: 'media/image-00.png', kind: 'question', questionIndex: 0 },
    ] });
    if (init?.method === 'PUT') {
      saves.push((JSON.parse(String(init.body)) as { archive: QuizArchive }).archive);
      return Response.json({ revision: 'new' });
    }
    return Response.json({ archive, revision: 'original' });
  } });
  let view!: ReactTestRenderer;
  try {
    const gameState = new GameEngine(toRuntimeQuiz(archive)).snapshot(true);
    await act(async () => { view = create(createElement(MemoryRouter, null, createElement(QuizEditor, {
      passcode: 'host', gameState, onDirtyChange: (value) => { dirty = value; },
    })), { createNodeMock: (element) => element.type === 'dialog'
      ? { open: true, showModal() {}, close() {} } : { focus() {} } }); });
    const button = (text: string) => view.root.findAllByType('button').find((item) => item.children.join('') === text)!;
    const labelledButton = (label: string) => view.root.findByProps({ 'aria-label': label });
    const field = (text: string, type: 'input' | 'select') => view.root.findAllByType('label')
      .find((label) => label.children[0] === text)!.findByType(type);
    const text = () => JSON.stringify(view.toJSON());
    const upload = async (name: string) => {
      await act(async () => { field('Upload media', 'input').props.onChange({ currentTarget: { files: [new File(['data'], name)], value: name } }); });
    };

    await act(async () => { labelledButton('Choose cover image').props.onClick({ currentTarget: { focus() {} } }); });
    assert.match(text(), /media\/missing.png.*missing/);
    assert.equal(view.root.findAllByType('img').length, 0);
    assert.equal(view.root.findAllByProps({ className: 'media-browser-list' })[0].findAllByType('button').length, 20);
    assert.doesNotMatch(text(), /media\/music.mp3/);
    files.push('media/new-external.png'); files.sort();
    await act(async () => { button('Refresh media').props.onClick(); });
    await act(async () => { field('Search media', 'input').props.onChange({ target: { value: 'new-external' } }); });
    assert.match(text(), /media\/new-external.png/);
    assert.equal(dirty, false);
    await act(async () => { field('Search media', 'input').props.onChange({ target: { value: 'IMAGE-22' } }); });
    await act(async () => { button('media/image-22.png').props.onClick(); });
    assert.equal(view.root.findAllByType('img').length, 1);
    await act(async () => { button('Cancel').props.onClick(); });
    assert.equal(dirty, false);
    assert.match(text(), /media\/missing.png.*missing/);

    await act(async () => { labelledButton('Choose cover image').props.onClick({ currentTarget: { focus() {} } }); });
    await act(async () => { field('Search media', 'input').props.onChange({ target: { value: 'IMAGE-22' } }); });
    await act(async () => { button('media/image-22.png').props.onClick(); });
    await act(async () => { button('Select media').props.onClick(); });
    assert.equal(dirty, true);
    assert.match(text(), /media\/image-22.png/);

    await act(async () => { labelledButton('Choose clue media').props.onClick({ currentTarget: { focus() {} } }); });
    const usage = () => view.root.findByProps({ className: 'media-usage' }).findAllByType('p').map((item) => item.children.join(''));
    assert.deepEqual(usage(), ['Current edits: Question 1', 'Last loaded or saved in editor: Question 1', 'Running quiz: Question 1']);
    await upload('sound.mp3');
    assert.match(text(), /cannot be selected here/);
    assert.equal(view.root.findAllByType('audio').length, 0);
    await upload('invalid.svg');
    assert.match(text(), /Unsupported upload/);
    await upload('picture.png');
    assert.match(text(), /Uploaded media\/uploaded-picture.png/);
    assert.equal(view.root.findAllByType('img').length, 1);
    await act(async () => { button('Select media').props.onClick(); });

    await act(async () => { view.root.findByType('details').props.onToggle({ currentTarget: { open: true } }); });
    assert.equal(view.root.findAllByType('img').length, 0);
    assert.equal(view.root.findByProps({ className: 'media-browser-list' }).findAllByType('button').length, 20);
    await act(async () => { button('Next page').props.onClick(); });
    assert.match(text(), /Page.*2.*of.*2/);
    await act(async () => { field('Media type', 'select').props.onChange({ target: { value: 'audio' } }); });
    assert.match(text(), /media\/music.mp3/);
    assert.match(text(), /media\/uploaded-sound.mp3/);
    assert.doesNotMatch(text(), /media\/clip.mp4/);
    await act(async () => { button('media/uploaded-sound.mp3').props.onClick(); });
    assert.equal(view.root.findAllByType('audio').length, 1);
    await act(async () => { button('Delete file').props.onClick(); });
    assert.deepEqual(deletes, ['media/uploaded-sound.mp3']);

    await act(async () => { field('Media type', 'select').props.onChange({ target: { value: 'image' } }); });
    await act(async () => { field('Search media', 'input').props.onChange({ target: { value: 'uploaded-picture' } }); });
    await act(async () => { button('media/uploaded-picture.png').props.onClick(); });
    await act(async () => { button('Delete file').props.onClick(); });
    assert.match(text(), /referenced by your current edits/);
    assert.equal(deletes.length, 1);

    await act(async () => { field('Search media', 'input').props.onChange({ target: { value: 'image-00' } }); });
    await act(async () => { button('media/image-00.png').props.onClick(); });
    assert.deepEqual(usage(), ['Current edits: No references', 'Last loaded or saved in editor: Question 1', 'Running quiz: Question 1']);
    await act(async () => { button('Delete file').props.onClick(); });
    assert.match(text(), /Referenced by the saved or currently loaded quiz/);
    assert.deepEqual(deletes, ['media/uploaded-sound.mp3', 'media/image-00.png']);

    await act(async () => { button('Save quiz').props.onClick(); });
    assert.equal(saves[0].quiz.coverImage, 'media/image-22.png');
    assert.equal(saves[0].questions[0].media, 'media/uploaded-picture.png');
    assert.equal(dirty, false);

    await act(async () => { view.root.findByType('details').props.onToggle({ currentTarget: { open: false } }); });
    await act(async () => { field('Clue type', 'select').props.onChange({ target: { value: 'video' } }); });
    await act(async () => { labelledButton('Choose clue media').props.onClick({ currentTarget: { focus() {} } }); });
    assert.match(text(), /media\/clip.mp4/);
    assert.doesNotMatch(text(), /media\/music.mp3/);
    let prevented = false;
    await act(async () => { view.root.findByType('dialog').props.onCancel({ preventDefault: () => { prevented = true; } }); });
    assert.equal(prevented, true);
    assert.equal(view.root.findAllByType('dialog').length, 0);
    await act(async () => { labelledButton('Choose clue media').props.onClick({ currentTarget: { focus() {} } }); });
    await act(async () => { button('media/clip.mp4').props.onClick(); });
    assert.equal(view.root.findAllByType('video').length, 1);
    await act(async () => { button('Select media').props.onClick(); });
    await act(async () => { field('Clue type', 'select').props.onChange({ target: { value: 'audio' } }); });
    await act(async () => { labelledButton('Choose clue media').props.onClick({ currentTarget: { focus() {} } }); });
    assert.match(text(), /media\/music.mp3/);
    assert.deepEqual(view.root.findByProps({ className: 'media-browser-list' }).findAllByType('button')
      .map((item) => item.children.join('')), ['media/music.mp3']);
    assert.match(text(), /media\/clip.mp4.*different type/);
    await act(async () => { button('media/music.mp3').props.onClick(); });
    await act(async () => { button('Select media').props.onClick(); });
    await act(async () => { button('Save quiz').props.onClick(); });
    assert.equal(saves[1].questions[0].type, 'audio');
    assert.equal(saves[1].questions[0].media, 'media/music.mp3');
  } finally {
    if (view) await act(async () => { view.unmount(); });
    Object.assign(globalThis, { fetch: originalFetch, window: originalWindow });
  }
});

test('type and buzz intro uses the same point-independent rules on TV and preview', () => {
  for (const scoring of [
    { pointMode: 'fixed' as const, buzzPoints: 863 },
    { pointMode: 'decay' as const, pointDecay: {
      startPoints: 863, minimumPoints: 50, dropPoints: 10, dropEverySeconds: 1, pointDecayDelaySeconds: 0,
    } },
  ]) {
    const question = { id: 'one', type: 'text' as const, mode: 'type-and-buzz' as const,
      question: 'Clue', answer: 'Answer', fixedPoints: 137, typingSeconds: 10, ...scoring };
    const game = new GameEngine({ id: 42, title: 'Quiz', questions: [question] });
    game.command({ id: 'start', revision: game.revision, action: { type: 'start' } });
    const live = game.snapshot();
    const preview = previewSnapshot(live, { question, settings: live.settings, index: 0, count: 1 }, 0);
    for (const [state, isPreview] of [[live, false], [preview, true]] as const) {
      const session = { state, connected: true, receivedAt: 0, playerId: null, error: null, pending: false,
        clearError() {}, command: async () => true, join: async () => true, buzz: async () => true, submitAnswer: async () => true };
      let view!: ReactTestRenderer;
      act(() => { view = create(createElement(MemoryRouter, null, createElement(SessionContext.Provider, { value: session },
        createElement(DisplayScreen, { state, connected: true, receivedAt: 0, preview: isPreview })))); });
      const intro = view.root.findByProps({ className: 'game-start-overlay type-buzz-intro' });
      assert.deepEqual(intro.findAllByType('p').map((item) => item.children.join('')), [
        'Type before the first buzz.', 'First correct buzz can earn the most points!',
        'Wrong buzz loses half.', 'Correct buzz replaces your typed points.',
      ]);
      assert.doesNotMatch(intro.findAllByType('p').map((item) => item.children.join('')).join(' '), /137|863/);
      act(() => { view.unmount(); });
    }
  }
});

test('preview timeline matches typed deadlines, image reveal, media offsets and buzzer points', () => {
  const game = new GameEngine({ id: 42, title: 'Quiz', questions: [{
    id: 'one', type: 'text', mode: 'buzzer', question: 'Live', answer: 'LIVE SECRET',
  }] }, undefined, serverSettingsSchema.parse({}));
  game.settings.pointDecayDelaySeconds = 0;
  const base = game.snapshot(true);
  const image = { id: 'c1283d6f-bdd5-4d28-99c1-f2b344406394', type: 'image' as const,
    mode: 'typed' as const, question: 'Draft', answer: 'Preview only', media: 'media/image.png',
    timerSeconds: 8, fixedPoints: 250, reveal: { effect: 'tiles' as const, durationSeconds: 20 } };
  const preview = { question: image, settings: base.settings, index: 3, count: 5 };
  const atHalf = previewSnapshot(base, preview, 5000);
  const combined = { ...image, mode: 'type-and-buzz' as const, buzzPoints: 500, typingSeconds: 10 };
  const customBase = { ...base, serverSettings: { ...base.serverSettings, typeBuzzAnnouncementSeconds: 7 } };
  const intro = previewSnapshot(customBase, { ...preview, question: combined }, 6000);
  assert.equal(intro.phase, 'TYPE_BUZZ_INTRO');
  assert.equal(intro.typeBuzzIntroMs, 1000);
  assert.equal(previewSnapshot(customBase, { ...preview, question: combined }, 7000).phase, 'NEXT_ROUND');
  assert.equal(atHalf.revealProgress, 0.25);
  assert.equal(atHalf.clueElapsedMs, 5000);
  assert.equal(atHalf.question?.media, '/media/quiz/image.png');
  assert.equal(atHalf.question?.reveal?.columns, 8);
  assert.equal(atHalf.phase, 'QUESTION_OPEN');
  assert.equal(atHalf.players.length, 0);
  assert.equal(atHalf.revealedAnswer, null);
  assert.equal(atHalf.privateAnswer, undefined);
  assert.equal(JSON.stringify(atHalf).includes('LIVE SECRET'), false);
  const finished = previewSnapshot(base, preview, 15000);
  assert.equal(finished.clueElapsedMs, 8000);
  assert.equal(finished.revealProgress, 0.4);
  assert.equal(finished.clockRunning, false);
  assert.equal(finished.phase, 'QUESTION_CLOSED');
  const video = { ...image, type: 'video' as const, mode: 'buzzer' as const, media: 'media/video.mp4',
    fixedPoints: undefined, timerSeconds: undefined, reveal: undefined, playback: { startSeconds: 4, endSeconds: 12 } };
  const buzzer = previewSnapshot(base, { ...preview, question: video }, 6000);
  assert.equal(buzzer.mediaPositionSeconds, 10);
  assert.equal(buzzer.currentPoints, 400);
  assert.equal(buzzer.phase, 'QUESTION_OPEN');
});
