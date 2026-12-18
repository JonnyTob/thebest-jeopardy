import { useAnimatedState, useSession } from '../session';
import { Avatar, Brand, Connection, JoinLink, QuizName, SessionError, buzzerLabel, nextRoundCountdownText } from '../components/Common';
import { QuestionClue } from '../components/QuestionClue';
import { QuizCover } from '../components/QuizCover';
import { CountdownSound } from '../components/CountdownSound';
import { FinalResults } from '../components/FinalResults';
import { branding } from '../branding';
import { buzzerPointMode, REVIEW_GROUP_MS, REVIEW_RESULT_MS, startCountdownText } from '../../shared/game';
import type { Snapshot } from '../../shared/protocol';

export function DisplayPage() {
  const { connected, receivedAt } = useSession();
  const state = useAnimatedState();
  if (!state) return <main className="loading-screen"><Brand /><h1>Connecting to the show...</h1><SessionError /></main>;
  return <DisplayScreen state={state} connected={connected} receivedAt={receivedAt} />;
}

export function DisplayScreen({ state, connected, receivedAt, preview = false }: {
  state: Snapshot; connected: boolean; receivedAt: number; preview?: boolean;
}) {
  const group = state.phase === 'REVIEW_GROUP' ? state.reviewGroup : null;
  const starting = state.phase === 'STARTING';
  const nextRound = state.phase === 'NEXT_ROUND';
  return <>
    {!preview && <CountdownSound sound={state.serverSettings.countdownSound}
      reviewCorrectSound={state.serverSettings.reviewCorrectSound}
      reviewWrongSound={state.serverSettings.reviewWrongSound}
      introMusic={state.serverSettings.introMusic} lobby={state.phase === 'LOBBY'}
      endMusic={state.serverSettings.endMusic}
      podiumMusicVolume={state.serverSettings.podiumMusicVolume}
      podiumFanfareVolume={state.serverSettings.podiumFanfareVolume}
      endGameId={state.phase === 'GAME_FINISHED' ? state.endGameId ?? null : null}
      podium={state.podium}
      endGameElapsedMs={state.endGameElapsedMs ?? state.podium?.completeMs ?? 9000}
      id={state.countdownId}
      phase={starting ? 'STARTING' : nextRound ? 'NEXT_ROUND' : null}
      remaining={starting ? state.startCountdownMs : nextRound ? state.nextRoundCountdownMs : null}
      reviewResultId={group ? (group.outcome === 'missing' ? null : `${group.id}:${group.pageIndex}`)
        : state.buzzResult?.id ?? state.reviewResultId}
      reviewRemainingMs={group?.remainingMs ?? state.buzzResult?.remainingMs ?? state.reviewRemainingMs}
      reviewCorrect={group ? group.outcome === 'missing' ? null : group.outcome === 'correct' : state.buzzResult?.correct ?? state.review?.correct ?? null}
      reviewHoldMs={group ? REVIEW_GROUP_MS : REVIEW_RESULT_MS}
      connected={connected} receivedAt={receivedAt} />}
    <DisplayScreenContent state={state} connected={connected} receivedAt={receivedAt} preview={preview} />
  </>;
}

function DisplayScreenContent({ state, connected, receivedAt, preview }: {
  state: Snapshot; connected: boolean; receivedAt: number; preview: boolean;
}) {
  const active = state.phase === 'ANSWERING' || state.phase === 'BUZZ_RESULT'
    ? state.players.find((p) => p.id === state.activePlayerId) : undefined;
  const players = state.leaderboardIds.slice(0, state.settings.leaderboardCount)
    .flatMap((id) => state.players.find((p) => p.id === id) ?? []);
  const lobby = state.phase === 'LOBBY';
  const starting = state.phase === 'STARTING';
  const nextRound = state.phase === 'NEXT_ROUND';
  const preGame = lobby || starting;
  const countdownText = nextRound ? nextRoundCountdownText(state.nextRoundCountdownMs) : startCountdownText(state.startCountdownMs ?? 0);
  const finished = state.phase === 'GAME_FINISHED';
  const open = state.phase === 'QUESTION_OPEN' && !state.paused && connected;
  const typed = state.question?.mode === 'typed';
  const combined = state.question?.mode === 'type-and-buzz';
  const intro = state.phase === 'TYPE_BUZZ_INTRO';
  const group = state.phase === 'REVIEW_GROUP' ? state.reviewGroup : null;

  if (!preview && lobby && state.startupStep !== 'lobby') return <main className="tv-shell startup-screen">
    <header className="tv-header"><Brand /><QuizName title={state.settings.title} id={state.quizId} />
      <span className="question-counter">{state.startupStep === 'welcome' ? 'WELCOME' : 'HOW TO PLAY'}</span></header>
    {!connected && <div className="tv-offline" role="alert">Connection lost. Waiting to reconnect.</div>}
    <div className="tv-errors"><SessionError /></div>
    <section className="startup-layout">
      <div className="panel startup-main">
        {state.startupStep === 'welcome' ? <><span className="eyebrow">WELCOME TO {branding.name.toUpperCase()}</span>
          <h1>Bring everyone into the game.</h1>
          <p>Play together on the big screen, answer on your phone, and buzz in for your moment.</p>
          <strong>{branding.tagline}</strong>
          {state.wifi && <section className="startup-wifi" aria-label="Wi-Fi details">
            <div><span className="eyebrow">CONNECT TO WI-FI</span>
              <p>Network: <strong>{state.wifi.network}</strong></p>
              {state.wifi.password && <p>Password: <strong>{state.wifi.password}</strong></p>}</div>
            <div className="startup-wifi-join">
              <JoinLink compact minimal />
            </div>
          </section>}</> : <><span className="eyebrow">BEFORE WE BEGIN</span>
          <h1>{state.startupRules.title}</h1>
          <ol className="startup-rules">{state.startupRules.rules.map((rule, index) => <li key={index}>{rule}</li>)}</ol></>}
      </div>
      <aside className="panel startup-players"><span className="eyebrow">PLAYERS JOINING</span>
        <div className="startup-count" role="status" aria-live="polite">{state.players.length} <small>joined</small></div>
        <p>{state.players.filter((player) => player.connected).length} connected</p>
        <ul>{state.players.map((player) => <li key={player.id}><Avatar id={player.avatarId} />
          <span>{player.name}</span>{!player.connected && <small>offline</small>}</li>)}</ul>
      </aside>
    </section>
  </main>;

  if (finished) return <main className="tv-shell final-screen">
    <header className="tv-header"><Brand staticView={preview} /><QuizName title={state.settings.title} id={state.quizId} />
      <span className="question-counter">THAT IS A WRAP</span></header>
    {!connected && <div className="tv-offline" role="alert">Connection lost. Waiting to reconnect.</div>}
    <FinalResults state={state} />
  </main>;

  return <main className="tv-shell">
    <header className="tv-header"><Brand staticView={preview} /><QuizName title={state.settings.title} id={state.quizId} />
      <span className="question-counter">{lobby ? 'WELCOME TO THE SHOW' : starting ? 'GET READY' : finished ? 'THAT IS A WRAP' :
        `QUESTION ${String(state.questionIndex + 1).padStart(2, '0')} / ${state.questionCount}`}</span></header>
    {!connected && <div className="tv-offline" role="alert">Connection lost. Buzzing is unavailable while reconnecting.</div>}
    {!preview && <div className="tv-errors"><SessionError /></div>}
    <section className="tv-stage">
      <div className={`panel clue-panel ${preGame ? 'lobby-cover-panel' : ''}`}>
        {preGame ? <QuizCover key={`${state.quizId}:${state.coverImage}`} title={state.settings.title} id={state.quizId} image={state.coverImage} />
          : intro || (preview && nextRound) ? <div className="tv-welcome"><h1>Get ready to play</h1></div> : <QuestionClue state={state} preview={preview} />}
      </div>
      <aside className={`panel tv-buzzer ${lobby ? 'lobby-buzzer' : open ? 'is-open' : active ? 'is-answering' : ''}`}>
        <span className="eyebrow">{typed ? 'ANSWER STATUS' : 'BUZZER STATUS'}</span>
        <div className="buzzer-status"><span className="buzzer-orb" /><h2>{connected ? buzzerLabel(state) : 'RECONNECTING'}</h2></div>
        {!preGame && !finished && state.question && <section className="tv-question-points" aria-label="Question points">
          <span>{combined ? 'BUZZER POINTS' : buzzerPointMode(state.question) === 'fixed' ? 'FIXED POINTS' : 'TIMED POINTS'}</span><strong>{state.currentPoints.toLocaleString()} <small>pts</small></strong>
          {combined && <span>TYPE FOR {state.question.fixedPoints} POINTS</span>}
        </section>}
        {lobby ? <div className="lobby-join"><JoinLink compact /></div>
          : active ? <div className="answering-player"><Avatar id={active.avatarId} /><h2>{active.name}</h2>
          {state.buzzResult ? <><strong className={state.buzzResult.correct ? 'positive' : 'negative'}>
            {state.buzzResult.delta > 0 ? '+' : ''}{state.buzzResult.delta} points</strong>
            <p>{state.buzzResult.correct ? combined ? 'Typed answer review follows.' : 'Next question coming up.' : 'Buzzers reopen after the result.'}</p></>
            : <p>The floor is yours.</p>}</div>
          : <div className="buzzer-idle"><span className="giant-q">?</span><p>{group
            ? 'Fast approval results are being shown on the clue.' : typed
              ? `${state.submissionCount} of ${state.players.length} submitted` : combined && open ? `${state.submissionCount} submitted. ${state.submissionsClosed ? 'Typing closed.' : 'Typing closes on the first buzz.'}` : state.phase === 'MEDIA_FINISH' ? 'Watch the rest of the clue. Buzzing is closed.' : open ? 'Know the answer? Make your move.' : 'Eyes on the next clue.'}</p></div>}
        {!preGame && <div className="buzzer-footer"><span>{state.phase === 'MEDIA_FINISH' ? 'FINISHING CLUE / SCORE FROZEN' : state.clockRunning ? 'CLUE PLAYING' : 'CLUE PAUSED'}</span>
          <small>{state.phase === 'MEDIA_FINISH' ? 'Buzzing is closed' : group ? 'Watch the group results' : typed && state.phase !== 'QUESTION_OPEN' ? 'Submissions closed / watch the TV' : typed ? 'Type your answer on your phone' : active ? 'No rush. Answer out loud.' : open ? 'First buzz takes the floor' : 'The gamemaster has control'}</small></div>}
      </aside>
    </section>
    <section className="tv-leaderboard" aria-label="Leaderboard">
      <div className="leaderboard-heading"><span>TOP {Math.min(state.settings.leaderboardCount, state.players.length)} OF {state.players.length} PLAYERS</span>
        <span>{state.players.filter((p) => p.connected).length} CONNECTED</span></div>
      <div className="leaderboard-row">
        {players.map((player, index) => <div key={player.id} className={`leader-card ${player.id === state.activePlayerId ? 'active' : ''}`}>
          <span className="rank-tag">{index + 1}</span><Avatar id={player.avatarId} />
          <div className="leader-details"><strong title={player.name}>{player.name}</strong><span className={player.score < 0 ? 'negative' : ''}>{player.score.toLocaleString()}</span></div>
        </div>)}
        {!players.length && <div className="empty-leaderboard">{lobby ? 'Your name could be here. Scan the code to join.' : 'No players in this game yet.'}</div>}
      </div>
    </section>
    <div className="sr-only"><Connection connected={connected} /></div>
    {(starting || nextRound) && <div className="game-start-overlay">
      <div className="game-start-ring" aria-hidden="true" />
      <div className="game-start-content">
        <span className="eyebrow">{nextRound ? 'NEXT ROUND' : 'THE GAME IS ABOUT TO BEGIN'}</span>
        <div role="status" aria-live="polite" aria-atomic="true">
          <strong key={countdownText} className={`game-start-number ${countdownText === "LET'S GO!" ? 'game-start-go' : ''}`}>
            {countdownText}
          </strong>
        </div>
        <p>{connected ? 'Eyes on the screen. Get ready to play.' : 'Connection lost. Waiting to reconnect...'}</p>
      </div>
    </div>}
    {intro && <div className="game-start-overlay type-buzz-intro" role="status" aria-live="polite">
      <div className="game-start-ring" aria-hidden="true" /><div className="game-start-content">
        <span className="eyebrow">TYPE + BUZZ</span><h1>BIGGER STAKES - BIGGER REWARDS</h1>
        {/* <p>Type before the first buzz.</p> --> */}
        <p className="type-buzz-highlight">First correct buzz earn the most points!</p>
        <p style={{ marginTop: '2em' }}>But wrong buzz loses half.</p>
        <p>Type your answear to play safe earning less points.</p>
        <strong className="type-buzz-countdown">{Math.ceil((state.typeBuzzIntroMs ?? 0) / 1000)}</strong>
      </div>
    </div>}
  </main>;
}
