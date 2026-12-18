import { useEffect, useState, type FormEvent } from 'react';
import { buzzerPointMode, rankPlayers, startCountdownText, wrongAnswerPenalty } from '../../shared/game';
import { serverSettingsSchema, settingsSchema, type Player, type Settings, type Snapshot } from '../../shared/protocol';
import { SessionProvider, useAnimatedState, useSession } from '../session';
import { Avatar, Brand, Connection, JoinLink, PointBar, QuizName, SessionError, buzzerLabel, countdownSeconds, nextRoundCountdownText, questionTimerMs } from '../components/Common';
import { Media } from '../components/Media';
import { QuizEditor } from '../components/QuizEditor';
import { QuizLibrary } from '../components/QuizLibrary';

const passcodeKey = 'quiz-night-host-passcode';

export function AdminPage() {
  const [passcode, setPasscode] = useState(() => sessionStorage.getItem(passcodeKey) ?? '');
  const [input, setInput] = useState('');
  const [requirePasscode, setRequirePasscode] = useState<boolean | null>(null);
  const [development, setDevelopment] = useState(false);
  const [configError, setConfigError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/info', { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error('Unable to load admin console settings.');
      const info: { serverSettings: unknown; development?: boolean } = await response.json();
      setRequirePasscode(serverSettingsSchema.parse(info.serverSettings).requireAdminPasscode);
      setDevelopment(info.development === true);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        console.error('Unable to load admin console settings:', cause);
        setConfigError('Unable to load admin console settings. Reload the page to try again.');
      }
    });
    return () => controller.abort();
  }, []);
  function login(event: FormEvent) {
    event.preventDefault();
    sessionStorage.setItem(passcodeKey, input);
    setPasscode(input);
  }
  if (requirePasscode === null) return <main className="login-shell"><Brand subtitle="Host console" />
    <section className="panel">{configError ? <><p role="alert">{configError}</p>
      <button onClick={() => location.reload()}>Reload</button></> : <h1>Loading host console...</h1>}</section></main>;
  if (requirePasscode && !passcode) return <main className="login-shell"><Brand subtitle="Private host console" />
    <form className="panel" onSubmit={login}><span className="eyebrow">YOU'RE RUNNING THE SHOW</span><h1>Welcome, gamemaster.</h1>
      <p>Enter the host passcode printed in the server terminal. Keep this screen off the TV.</p>
      <label>Host passcode<input type="password" autoComplete="current-password" required value={input} onChange={(event) => setInput(event.target.value)} /></label>
      <button className="primary wide">Unlock host console</button></form></main>;
  return <SessionProvider key={passcode} role="host" passcode={passcode}><AdminConsole passcode={passcode} development={development} requirePasscode={requirePasscode} logout={() => {
    sessionStorage.removeItem(passcodeKey);
    setPasscode('');
    setInput('');
  }} /></SessionProvider>;
}

export function AdminConsole({ logout, requirePasscode, development, passcode = '' }: { logout: () => void; requirePasscode: boolean; development: boolean; passcode?: string }) {
  const { connected, command, pending } = useSession();
  const state = useAnimatedState();
  const [tab, setTab] = useState<'live' | 'setup' | 'editor' | 'library'>('live');
  const [editorQuizId, setEditorQuizId] = useState<number | undefined>();
  const [editorDirty, setEditorDirty] = useState(false);
  function navigate(next: 'live' | 'setup' | 'editor' | 'library') {
    if (next === tab) return;
    if (tab === 'editor' && next !== 'editor' && editorDirty && !window.confirm('Discard unsaved quiz changes?')) return;
    setEditorDirty(false);
    setTab(next);
  }
  const [confirm, setConfirm] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [wifiNetwork, setWifiNetwork] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const active = state?.players.find((p) => p.id === state.activePlayerId);
  const isOpen = state?.phase === 'QUESTION_OPEN';
  const answering = state?.phase === 'ANSWERING';
  const buzzResult = state?.phase === 'BUZZ_RESULT' ? state.buzzResult : null;
  const finishing = state?.phase === 'MEDIA_FINISH';
  const closed = state?.phase === 'QUESTION_CLOSED' || state?.phase === 'ANSWER_REVEALED';
  const combined = state?.question?.mode === 'type-and-buzz';
  const hasTypedAnswers = state?.question?.mode === 'typed' || combined;
  const typed = state?.question?.mode === 'typed' || (combined && ['QUESTION_CLOSED', 'REVIEW', 'REVIEW_GROUP', 'REVIEW_COMPLETE'].includes(state?.phase ?? ''));
  const readyForNext = state?.phase === 'REVIEW_COMPLETE' || (closed && (!hasTypedAnswers || state?.phase === 'ANSWER_REVEALED'));
  const undoDisabled = !connected || pending || state?.phase === 'STARTING' || (state?.phase === 'TYPE_BUZZ_INTRO' && state.questionIndex === 0);
  const disabled = undoDisabled || state?.phase === 'NEXT_ROUND' || state?.phase === 'TYPE_BUZZ_INTRO';
  return <main className="admin-shell">
    <header className="admin-header"><Brand subtitle="Private host console" />
      <nav aria-label="Host sections"><button className={tab === 'live' ? 'active' : ''} onClick={() => navigate('live')}>Live game</button>
        <button className={tab === 'setup' ? 'active' : ''} onClick={() => navigate('setup')}>Game setup</button>
        <button className={tab === 'library' ? 'active' : ''} onClick={() => navigate('library')}>Quiz library</button>
        <button className={tab === 'editor' ? 'active' : ''} onClick={() => { if (tab !== 'editor') setEditorQuizId(state?.quizId); navigate('editor'); }}>Quiz editor</button></nav>
      <div className="header-actions"><Connection connected={connected} /><a href="/display" target="_blank" rel="noreferrer">Open TV &nearr;</a>
        {requirePasscode && <button className="quiet" onClick={() => { if (!editorDirty || window.confirm('Discard unsaved quiz changes?')) logout(); }}>Lock console</button>}</div></header>
    <SessionError />
    {development && state && <section className="panel" aria-label="Development controls">
      <span className="eyebrow">DEVELOPMENT ONLY</span>
      {confirmRestart ? <div className="notice"><p>Restart the quiz from the lobby? All players, scores, answers and progress will be cleared. Players must join again. Quiz setup is kept.</p>
        <button className="danger" disabled={!connected || pending} onClick={() => {
          void command({ type: 'restartQuiz' }).then((ok) => { if (ok) { setConfirmRestart(false); setConfirm(false); } });
        }}>Confirm restart quiz</button>
        <button className="quiet" onClick={() => setConfirmRestart(false)}>Cancel</button></div>
        : <button className="danger" disabled={!connected || pending} onClick={() => setConfirmRestart(true)}>Restart Quiz</button>}
    </section>}
    {state?.serverSettings.requireAdminPasscode === false && <div className="notice" role="status">Admin passcode protection is disabled. Anyone who can reach this server can control the quiz.</div>}
    {!connected && <div className="notice" role="status">Host controls are disabled until connected. If the passcode was rejected, lock the console and try again.</div>}
    {!state ? <section className="panel"><h1>Connecting to the game...</h1></section>
      : tab === 'library' ? <QuizLibrary passcode={passcode} state={state} connected={connected} onLive={() => navigate('live')}
        onEdit={(id) => { setEditorQuizId(id); navigate('editor'); }} />
      : tab === 'editor' ? <QuizEditor key={editorQuizId ?? state.quizId} quizId={editorQuizId ?? state.quizId} passcode={passcode} onDirtyChange={setEditorDirty} gameState={state} />
      : tab === 'setup' ? <Setup state={state} /> : <>
        <section className="panel game-heading"><div><span className="eyebrow">{state.phase === 'LOBBY' ? "LET'S GET EVERYONE IN" : 'YOU CALL THE SHOTS'}</span>
          <h1><QuizName title={state.settings.title} id={state.quizId} /></h1><p>{state.phase === 'LOBBY' ? 'Lobby open / waiting for players' :
            state.phase === 'STARTING' ? 'Starting game / first question opens after the countdown' :
            state.phase === 'NEXT_ROUND' ? 'Next round / answering opens after the countdown' :
            state.phase === 'GAME_FINISHED' ? 'Game finished / final standings' :
              `Question ${state.questionIndex + 1} of ${state.questionCount} / ${buzzerLabel(state).toLowerCase()}`}</p></div>
          <div className={`phase-pill ${answering ? 'amber' : ''}`}>{state.phase === 'LOBBY' ? 'WAITING FOR PLAYERS' : state.phase.replaceAll('_', ' ')}</div></section>
        {state.phase === 'LOBBY' ? <section className="panel lobby-controls"><JoinLink editable />
          <div><span className="eyebrow">STARTUP / {state.startupStep === 'welcome' ? '1' : state.startupStep === 'rules' ? '2' : '3'} OF 3</span>
            <h2>{state.startupStep === 'welcome' ? 'Welcome screen on TV' : state.startupStep === 'rules' ? 'Rules on TV' : 'Lobby on TV'}</h2>
            <p>{state.players.length} joined / {state.players.filter((player) => player.connected).length} connected</p>
            {state.startupStep === 'welcome' && <form onSubmit={(event) => {
              event.preventDefault();
              void command({ type: 'showWifi', network: wifiNetwork, password: wifiPassword }).then((ok) => {
                if (ok) setWifiPassword('');
              });
            }}>
              <p>Publish Wi-Fi details on the TV for everyone to see. Details are kept only for this session.</p>
              <label>Wi-Fi network<input required maxLength={100} value={wifiNetwork}
                onChange={(event) => setWifiNetwork(event.target.value)} /></label>
              <label>Wi-Fi password (optional)<input type="password" autoComplete="off" maxLength={100} value={wifiPassword}
                onChange={(event) => setWifiPassword(event.target.value)} /></label>
              <div className="ruling-buttons"><button disabled={disabled || !wifiNetwork.trim()}>Publish Wi-Fi details</button>
                {state.wifi && <button type="button" disabled={disabled} onClick={() => { void command({ type: 'hideWifi' }); }}>Hide Wi-Fi details</button>}</div>
              {state.wifi && <p role="status">Wi-Fi details are visible on the TV.</p>}
            </form>}
            {state.startupStep === 'rules' && <p>{state.startupRules.title}: {state.startupRules.rules.join(' ')}</p>}
            {state.startupStep === 'lobby'
              ? <button className="primary wide" disabled={disabled} onClick={() => { void command({ type: 'start' }); }}>Start quiz</button>
              : <button className="primary wide" disabled={disabled} onClick={() => { void command({ type: 'nextStartup' }); }}>
                {state.startupStep === 'welcome' ? 'Show rules' : 'Show lobby'}</button>}</div></section>
          : state.phase === 'STARTING' ? <section className="panel" role="status">
            <h2>{startCountdownText(state.startCountdownMs ?? 0)}</h2>
            <p>Watch the TV. The first question, media and answering open after the four-second countdown.</p>
          </section>
          : state.phase === 'NEXT_ROUND' ? <section className="panel" role="status" aria-live="polite" aria-atomic="true">
            <span className="eyebrow">NEXT ROUND</span>
            <h2>{nextRoundCountdownText(state.nextRoundCountdownMs)}</h2>
            <p>{connected ? 'The next question opens automatically after this three-second countdown.' : 'Connection lost. Waiting to reconnect...'}</p>
          </section>
          : state.phase === 'TYPE_BUZZ_INTRO' ? <section className="panel" role="status"><h2>Type + buzz</h2>
            <p>Rules on TV. The countdown starts in {countdownSeconds(state.typeBuzzIntroMs ?? 0)}s.</p></section>
          : state.phase === 'GAME_FINISHED' ? <section className="panel"><h2>Final standings</h2><p>Scores are still adjustable below. {development ? 'Use Restart Quiz above for a new session.' : 'Restart the server for a new session.'}</p></section>
            : <div className="admin-game-grid">
              <section className="panel admin-question"><span className="eyebrow">CURRENT QUESTION / {state.question?.type.toUpperCase()} / {combined ? 'TYPE + BUZZ' : typed ? 'EVERYONE ANSWERS' : 'BUZZER'}</span>
                <h2>{state.question?.question}</h2><div className="admin-media"><Media state={state} preview /></div>
                <div className="private-answer"><span className="eyebrow">PRIVATE ANSWER / HOST ONLY</span><strong>{state.privateAnswer}</strong></div>
                {combined ? <p>Type: +{state.question?.fixedPoints} or −{wrongAnswerPenalty(state.question?.fixedPoints ?? 0)} / Buzz: +{state.currentPoints} or −{wrongAnswerPenalty(state.currentPoints)} / Time remaining: {countdownSeconds(questionTimerMs(state) - state.clueElapsedMs)}s</p>
                  : typed ? <p>{state.currentPoints} {state.question?.pointMode === 'decay' ? 'points' : 'fixed points'} / time remaining: {countdownSeconds(questionTimerMs(state) - state.clueElapsedMs)}s</p>
                    : buzzerPointMode(state.question) === 'fixed' ? <p>Fixed buzzer points: {state.currentPoints} / Time remaining: {countdownSeconds(questionTimerMs(state) - state.clueElapsedMs)}s</p> : <PointBar state={state} />}</section>
              <section className="panel game-actions"><span className="eyebrow">GAME ACTIONS</span>
                {finishing && <div className="notice" role="status"><strong>Finishing the clue / score frozen</strong>
                  <p>{!connected ? 'Connection lost. Waiting to reconnect...' : state.mediaFinishNeedsSkip
                    ? 'Duration unknown. Skip media to continue when the clue has finished.'
                    : `Advancing automatically when the clue finishes (${Math.ceil((state.mediaFinishRemainingMs ?? 0) / 1000)}s remaining).`}</p></div>}
                {typed ? <>
                  <h2>{buzzerLabel(state)}</h2>
                  {state.phase === 'REVIEW_GROUP' && state.reviewGroup && <div className="notice" role="status">
                    <strong>{state.reviewGroup.outcome === 'correct' ? 'Correct' : state.reviewGroup.outcome === 'missing' ? 'No answer' : 'Wrong'} group on TV</strong>
                    {state.reviewGroup.pageCount > 1 && <p>Page {state.reviewGroup.pageIndex + 1} of {state.reviewGroup.pageCount}</p>}
                    <p>{connected ? 'Advancing automatically to the next review.' : 'Connection lost. Waiting to reconnect...'}</p>
                  </div>}
                  {state.phase === 'REVIEW' && state.review && <div className="notice">
                    <strong>{state.players.find((player) => player.id === state.review?.playerId)?.name}</strong>
                    <p>{state.review.answer ?? 'No answer'}</p>
                    <p>Answer {state.reviewIndex + 1} of {state.reviewCount}
                      {state.review.correct !== null && (state.review.correct ? ` / Correct +${state.review.points ?? state.question?.fixedPoints}` : ' / +0')}</p>
                    <div className="ruling-buttons"><button className="success" disabled={disabled || state.review.correct !== null || state.review.answer === null}
                      onClick={() => { void command({ type: 'judgeReview', correct: true }); }}>Correct +{state.review.points ?? state.question?.fixedPoints}</button>
                      <button className="danger" disabled={disabled || state.review.correct !== null}
                        onClick={() => { void command({ type: 'judgeReview', correct: false }); }}>{state.review.answer === null ? 'No answer +0' : `Wrong -${wrongAnswerPenalty(state.review.points ?? state.question?.fixedPoints ?? 0)}`}</button></div>
                    {state.review.correct !== null && <p role="status">{connected ? 'Advancing automatically after the result...' : 'Connection lost. Waiting to reconnect...'}</p>}
                  </div>}
                  <button disabled={disabled || state.phase !== 'QUESTION_CLOSED'}
                    onClick={() => { void command({ type: 'startReview' }); }}>
                    Start answer review</button>
                  {isOpen && <p className="muted">Submissions close automatically when time runs out. Use Close submissions to end them early.</p>}
                </> : <>
                {active && (answering || buzzResult) ? <div className="host-answering"><Avatar id={active.avatarId} /><div><h2>{active.name}</h2>
                  {buzzResult ? <p role="status" className={buzzResult.correct ? 'positive' : 'negative'}>
                    {buzzResult.correct ? 'Correct' : 'Wrong'} {buzzResult.delta > 0 ? '+' : ''}{buzzResult.delta} / {buzzResult.correct ? combined ? 'Typed review follows' : 'Advancing automatically' : 'Buzzers reopen automatically'}</p>
                    : <p>{state.pointsAtBuzz} frozen points / answering aloud</p>}</div></div> : <h2>{buzzerLabel(state)}</h2>}
                <div className="ruling-buttons"><button className="success" disabled={disabled || !answering}
                  onClick={() => { void command({ type: 'judge', correct: true }); }}>Correct +{state.pointsAtBuzz ?? state.currentPoints}</button>
                  <button className="danger" disabled={disabled || !answering}
                    onClick={() => { void command({ type: 'judge', correct: false }); }}>Wrong -{wrongAnswerPenalty(state.pointsAtBuzz ?? state.currentPoints)}</button></div>
                </>}
                <button disabled={disabled || !isOpen} onClick={() => { void command({ type: state.paused ? 'resume' : 'pause' }); }}>
                  {state.paused ? 'Resume clue' : 'Pause clue'} {typed ? '& submissions' : '& buzzers'}</button>
                <button disabled={disabled || !(isOpen || finishing)} onClick={() => { void command({ type: 'restartMedia' }); }}>Restart media only</button>
                {finishing && <button className="primary" disabled={disabled} onClick={() => { void command({ type: 'skipMedia' }); }}>Skip finishing media</button>}
                <button disabled={disabled || !(isOpen || answering)} onClick={() => { void command({ type: 'close' }); }}>
                  {typed ? 'Close submissions' : 'Close / skip question'}</button>
                <button disabled={disabled || (hasTypedAnswers ? state.phase !== 'REVIEW_COMPLETE' : state.phase !== 'QUESTION_CLOSED')} onClick={() => { void command({ type: 'reveal' }); }}>Reveal answer on TV</button>
                <button className="primary" disabled={disabled || !readyForNext} onClick={() => { void command({ type: 'next' }); }}>
                  {state.questionIndex === state.questionCount - 1 ? 'Finish quiz' : 'Next question'} &rarr;</button>
                <div className="action-divider" />
                <button disabled={undoDisabled || !state.canUndo} onClick={() => { void command({ type: 'undo' }); }}>Undo last score change</button>
                {confirm ? <div className="notice"><p>Reopen this clue and clear lockouts and typed answers? Existing scores stay unchanged.</p>
                  <button className="danger" disabled={disabled} onClick={() => { void command({ type: 'reset' }).then((ok) => { if (ok) setConfirm(false); }); }}>Confirm reset</button>
                  <button className="quiet" onClick={() => setConfirm(false)}>Cancel</button></div>
                  : <button className="quiet" disabled={disabled} onClick={() => setConfirm(true)}>Reset this question...</button>}
              </section>
            </div>}
        {hasTypedAnswers && state.phase !== 'GAME_FINISHED' && state.phase !== 'TYPE_BUZZ_INTRO' && <section className="panel">
          <div className="typed-answers-heading"><h2>Typed answers ({state.submissionCount} submitted)</h2></div>
          <p className="muted">After submissions close, optionally mark answers here privately or leave them for individual TV review. The TV shows previously judged correct and wrong answers in groups{state.serverSettings.showMissingAnswerGroup ? ', then players with no answer in a static group' : ''}. Each group page lasts four seconds. Unjudged answers follow individually.</p>
          {combined && <p className="muted">A correct buzzer winner is excluded from typed-answer review and receives only the buzzer award.</p>}
          {state.phase === 'QUESTION_CLOSED' && <p>{state.hostSubmissions?.filter((entry) => entry.answer !== null && entry.correct === null).length ?? 0} awaiting review.
            {' '}Start answer review to show judged groups first, then review remaining answers individually.</p>}
          {state.hostSubmissions?.length ? <ol className="host-submissions">{state.hostSubmissions.map((entry) => <li key={entry.playerId}>
            <div className="submission-row">
              <strong className="submission-player">Player: {state.players.find((player) => player.id === entry.playerId)?.name ?? 'Unknown player'}</strong>
              <div className="submission-text">Answer: {entry.answer ?? 'No answer / +0 automatically'}
                {entry.correct !== null && <span className={entry.correct ? 'positive' : 'negative'}>{entry.correct ? ` / Correct +${entry.points ?? state.question?.fixedPoints}` : ` / Wrong -${wrongAnswerPenalty(entry.points ?? state.question?.fixedPoints ?? 0)}`}</span>}</div>
            {entry.answer !== null && <div className="submission-rulings">
              <button className="success small" disabled={disabled || state.phase !== 'QUESTION_CLOSED' || entry.correct !== null || entry.answer === null}
                aria-label={`Mark ${state.players.find((player) => player.id === entry.playerId)?.name ?? 'player'} correct`}
                onClick={() => { void command({ type: 'judgeSubmission', playerId: entry.playerId, correct: true }); }}>Correct +{entry.points ?? state.question?.fixedPoints}</button>
              <button className="danger small" disabled={disabled || state.phase !== 'QUESTION_CLOSED' || entry.correct !== null}
                aria-label={`Mark ${state.players.find((player) => player.id === entry.playerId)?.name ?? 'player'} wrong`}
                onClick={() => { void command({ type: 'judgeSubmission', playerId: entry.playerId, correct: false }); }}>Wrong -{wrongAnswerPenalty(entry.points ?? state.question?.fixedPoints ?? 0)}</button>
            </div>}</div>
          </li>)}</ol> : <p>{state.submissionsClosed ? 'No answers to review.' : 'No answers submitted yet.'}</p>}</section>}
        <div className="admin-bottom-grid"><PlayerTable state={state} /><section className="panel game-log"><span className="eyebrow">SCORE LOG</span><h2>The night's numbers</h2>
          <button disabled={undoDisabled || !state.canUndo} onClick={() => { void command({ type: 'undo' }); }}>Undo last score change</button>
          {state.scoreEvents.length ? <ol>{state.scoreEvents.map((event) => <li key={event.id}><span>{event.description}</span>
            <strong className={event.delta < 0 ? 'negative' : 'positive'}>{event.delta > 0 ? '+' : ''}{event.delta}</strong></li>)}</ol>
            : <p className="muted">No score changes yet. All rulings and manual adjustments appear here.</p>}</section></div>
      </>}
  </main>;
}

function PlayerTable({ state }: { state: Snapshot }) {
  const { command, pending, connected } = useSession();
  const [sort, setSort] = useState('rank');
  const [search, setSearch] = useState('');
  const [removeId, setRemoveId] = useState<string | null>(null);
  const ranks = rankPlayers(state.players);
  const players = [...ranks].filter((p) => p.name.toLowerCase().includes(search.toLowerCase())).sort((a, b) => {
    if (sort === 'name') return a.name.localeCompare(b.name);
    if (sort === 'connection') return Number(b.connected) - Number(a.connected) || a.joinedOrder - b.joinedOrder;
    return 0;
  });
  const activeClue = state.phase === 'STARTING' || state.phase === 'NEXT_ROUND' || state.phase === 'QUESTION_OPEN' || state.phase === 'ANSWERING' || state.phase === 'BUZZ_RESULT' || state.phase === 'MEDIA_FINISH' || state.phase === 'REVIEW' || state.phase === 'REVIEW_GROUP'
    || state.phase === 'TYPE_BUZZ_INTRO' || (state.phase === 'QUESTION_CLOSED' && state.question?.mode !== 'buzzer');
  return <section className="panel players-panel"><div className="table-heading"><h2>Players <span className="count-badge">{state.players.length}</span></h2>
    <input aria-label="Search players" placeholder="Search players" value={search} onChange={(event) => setSearch(event.target.value)} />
    <select aria-label="Sort players" value={sort} onChange={(event) => setSort(event.target.value)}>
      <option value="rank">Sort: score / rank</option><option value="name">Sort: name</option><option value="connection">Sort: connection</option></select></div>
    <div className="table-scroll"><table><thead><tr><th>Rank</th><th>Player</th><th>Score</th><th>Connection</th><th>Eligibility</th><th>Adjust points</th><th>Manage</th></tr></thead>
      <tbody>{players.map((player) => <tr key={player.id}><td>{ranks.findIndex((p) => p.id === player.id) + 1}</td>
        <td><div className="table-player"><Avatar id={player.avatarId} /><strong>{player.name}</strong></div></td>
        <td className={player.score < 0 ? 'negative score-cell' : 'score-cell'}>{player.score.toLocaleString()}</td>
        <td><span className={player.connected ? 'positive' : 'muted'}>{player.connected ? 'Online' : 'Offline'}</span></td>
        <td><span className={`eligibility ${player.id === state.activePlayerId ? 'amber' : ''}`}>
          {player.id === state.activePlayerId && state.phase === 'ANSWERING' ? 'Answering' : state.lockedOutIds.includes(player.id) && activeClue
            ? `Locked out${state.lockoutRemainingMs[player.id] === undefined ? '' : ` (${Math.ceil(state.lockoutRemainingMs[player.id] / 1000)}s)`}` :
            state.phase === 'QUESTION_OPEN' && !state.paused && player.connected ? 'Ready' : 'Waiting'}</span></td>
        <td><ScoreAdjustment player={player} /></td><td><button className="quiet small" disabled={pending || !connected || activeClue}
          onClick={() => setRemoveId(player.id)}>Remove</button></td></tr>)}</tbody></table>
      {!players.length && <p className="empty-state">{state.players.length ? 'No matching players.' : 'The lobby is open. Players will appear here as they join.'}</p>}</div>
    {removeId && <div className="notice"><p>Remove {state.players.find((p) => p.id === removeId)?.name} and their score? This cannot be undone.</p>
      <button className="danger" disabled={pending || !connected || activeClue} onClick={() => { void command({ type: 'removePlayer', playerId: removeId }).then((ok) => { if (ok) setRemoveId(null); }); }}>Confirm remove</button>
      <button className="quiet" onClick={() => setRemoveId(null)}>Cancel</button></div>}
  </section>;
}

function ScoreAdjustment({ player }: { player: Player }) {
  const { command, pending, connected, state } = useSession();
  const [delta, setDelta] = useState('');
  const disabled = pending || !connected || state?.phase === 'STARTING' || state?.phase === 'NEXT_ROUND' || state?.phase === 'TYPE_BUZZ_INTRO' || state?.phase === 'BUZZ_RESULT' || state?.phase === 'MEDIA_FINISH' || state?.phase === 'REVIEW_GROUP' || state?.reviewResultId != null;
  return <form className="score-adjust" onSubmit={(event) => {
    event.preventDefault();
    if (disabled) return;
    void command({ type: 'adjust', playerId: player.id, delta: Number(delta) }).then((ok) => { if (ok) setDelta(''); });
  }}><input type="number" step="1" min="-100000" max="100000" required placeholder="+/-" disabled={disabled}
    aria-label={`Adjust ${player.name}'s score`} value={delta} onChange={(event) => setDelta(event.target.value)} />
    <button className="small" disabled={disabled || !delta || Number(delta) === 0}>Apply</button></form>;
}

function Setup({ state }: { state: Snapshot }) {
  const { command, connected, pending } = useSession();
  const [settings, setSettings] = useState<Settings>(state.settings);
  const [baseline, setBaseline] = useState<Settings>(state.settings);
  const [message, setMessage] = useState('');
  const editable = state.phase === 'LOBBY';
  const stale = JSON.stringify(baseline) !== JSON.stringify(state.settings);
  function save(event: FormEvent) {
    event.preventDefault();
    const parsed = settingsSchema.safeParse(settings);
    if (!parsed.success) { setMessage(parsed.error.issues[0].message); return; }
    void command({ type: 'setup', settings: parsed.data }).then((ok) => { if (ok) { setBaseline(parsed.data); setMessage('Game setup saved.'); } });
  }
  return <div className="setup-grid"><form className="panel setup-form" onSubmit={save}><span className="eyebrow">MAKE IT YOUR NIGHT</span><h1>Game setup</h1>
    <QuizName title={settings.title} id={state.quizId} />
    {!editable && <p className="notice">Setup is locked once the quiz starts.</p>}
    {stale && <div className="notice"><p>Game setup changed elsewhere. Reload the current setup before saving; your local edits will be discarded.</p>
      <button type="button" onClick={() => { setSettings(state.settings); setBaseline(state.settings); setMessage(''); }}>Reload current setup</button></div>}
    <fieldset disabled={!editable || !connected || pending || stale}>
      <label>Quiz title<input required maxLength={100} value={settings.title} onChange={(event) => setSettings({ ...settings, title: event.target.value })} /></label>
      <div className="settings-fields">{([
        ['leaderboardCount', 'TV leaderboard cards', 1, 12],
        ['questionTimerSeconds', 'Default question countdown seconds', 1, 3600],
        ['lockoutSeconds', 'Wrong-answer lockout seconds (0 = entire question)', 0, 300],
        ['maxAnswerLength', 'Maximum typed answer characters', 1, 500],
      ] as const).map(([key, label, min, max]) => <label key={key}>{label}<input type="number" required min={min} max={max} step="1"
        value={settings[key]} onChange={(event) => setSettings({ ...settings, [key]: Number(event.target.value) })} /></label>)}</div>
      <button className="primary" type="submit">Save setup</button></fieldset>
    {message && <p role="status">{message}</p>}
    <p className="muted">Configure points for each question in the quiz editor. Default point values come from settings.json.</p>
    <p className="muted">Save setup writes this quiz's game settings to its quiz.json file for future sessions.</p>
    <p className="muted">Timed lockouts start after the wrong-answer result and keep counting down during pauses and other players' answers. Players can buzz again when the timer ends and buzzers are open.</p>
  </form><section className="panel setup-guide"><h2>Global review setting</h2>
    <label className="setup-checkbox"><input type="checkbox" checked={state.serverSettings.showMissingAnswerGroup}
      disabled={!editable || !connected || pending}
      onChange={(event) => { void command({ type: 'setShowMissingAnswerGroup', enabled: event.target.checked }); }} />
      Show players with no answer on TV</label>
    <p>This setting is saved immediately for all quizzes. Players without an answer still receive zero points.</p>
    <h2>Before you start</h2><ol><li>Connect the TV and choose <strong>Extend</strong>, not Duplicate.</li>
    <li>Open <a href="/display" target="_blank" rel="noreferrer">the TV display</a> there and press F11.</li><li>Keep this private console on the laptop.</li>
    <li>Join phones on the same Wi-Fi. Allow the server port through the firewall.</li><li>For audio/video clues, enable playback in the TV browser.</li></ol>
    <h3>Question source</h3><code>Quiz archive</code><p>{state.questionCount} questions loaded. Save changes in Quiz editor, then load or reload the quiz from the library in the lobby.</p>
    <h3>Avatars & theme</h3><p>Six original, bundled SVG characters. Emerald Slate and gold game-show theme.</p><JoinLink compact /></section></div>;
}
