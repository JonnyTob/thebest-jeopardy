import { useState, type FormEvent } from 'react';
import { avatars, type AvatarId, type Snapshot } from '../../shared/protocol';
import { rankPlayers, wrongAnswerPenalty } from '../../shared/game';
import { useAnimatedState, useSession } from '../session';
import { Avatar, Brand, Connection, QuizName, SessionError, countdownSeconds, nextRoundCountdownText, questionTimerMs } from '../components/Common';
import { branding } from '../branding';

export function PlayPage() {
  const { connected, playerId, join, buzz, pending } = useSession();
  const state = useAnimatedState();
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<AvatarId>('fox');
  const player = state?.players.find((p) => p.id === playerId);
  const maxPlayerNameLength = state?.serverSettings.maxPlayerNameLength;
  const full = !!state && (state.playerCount ?? state.players.length) >= state.serverSettings.maxPlayers;
  const rank = state && player ? state.playerRank ?? rankPlayers(state.players).findIndex((p) => p.id === playerId) + 1 : 0;
  const lockedOut = !!playerId && !!state?.lockedOutIds.includes(playerId);
  const lockoutRemaining = playerId ? state?.lockoutRemainingMs[playerId] : undefined;
  const answering = !!playerId && state?.phase === 'ANSWERING' && state.activePlayerId === playerId;
  const open = state?.phase === 'QUESTION_OPEN' && !state.paused;
  const combined = state?.question?.mode === 'type-and-buzz';
  const typingOnly = combined && !state?.mySubmitted && !state?.submissionsClosed && (state?.clueElapsedMs ?? 0) < (state?.question?.typingSeconds ?? 0) * 1000;
  const buzzerQuestion = (state?.question?.mode === 'buzzer' || combined)
    && !['LOBBY', 'STARTING', 'NEXT_ROUND', 'TYPE_BUZZ_INTRO', 'GAME_FINISHED', 'REVIEW', 'REVIEW_GROUP'].includes(state!.phase);
  const canBuzz = buzzerQuestion && connected && open && !typingOnly && !lockedOut && !!player && !pending;
  let status = 'Waiting for the host';
  let detail = 'The next question is on its way.';
  if (!connected) { status = 'Reconnecting'; detail = 'Your score and place are saved on the server.'; }
  else if (state?.phase === 'LOBBY') { status = 'You are in!'; detail = 'Watch the TV while the host prepares the quiz.'; }
  else if (state?.phase === 'STARTING') { status = 'Game starting!'; detail = 'Watch the TV countdown. Answering opens when the first question appears.'; }
  else if (state?.phase === 'NEXT_ROUND') { status = `Next round: ${nextRoundCountdownText(state.nextRoundCountdownMs)}`; detail = 'Watch the TV. Buzzing opens when the next question appears.'; }
  else if (state?.phase === 'TYPE_BUZZ_INTRO') { status = 'Type + buzz'; detail = 'Type for smaller points or buzz for more. A correct buzz replaces your typed award; a wrong buzz loses points. Typing closes on the first buzz.'; }
  else if (state?.phase === 'MEDIA_FINISH') { status = 'Finishing the clue'; detail = 'Watch the TV. Buzzing is closed and scores are frozen.'; }
  else if (state?.phase === 'GAME_FINISHED') { status = 'That is a wrap!'; detail = 'Thanks for playing. See the TV for the final scores.'; }
  else if (state?.phase === 'BUZZ_RESULT' && state.buzzResult) {
    status = state.buzzResult.correct ? 'Correct answer!' : 'Wrong answer';
    detail = state.buzzResult.correct ? combined ? 'Typed answer review follows.' : 'Watch the TV. The next question is on its way.' : 'Buzzers reopen after the result.';
    if (combined && state.buzzResult.correct && state.buzzResult.playerId === playerId) detail = 'Your typed answer will not be scored.';
    if (state.buzzResult.playerId === playerId) detail = `${state.buzzResult.delta > 0 ? '+' : ''}${state.buzzResult.delta} points. ${detail}`;
  }
  else if (answering) { status = 'You buzzed first!'; detail = 'Say your answer out loud. The host will make the call.'; }
  else if (lockedOut && (state?.phase === 'QUESTION_OPEN' || state?.phase === 'ANSWERING')) {
    status = lockoutRemaining === undefined ? 'Locked out' : `Locked out: ${Math.ceil(lockoutRemaining / 1000)}s`;
    detail = lockoutRemaining === undefined ? 'You have used your attempt. You are back in next question.'
      : 'You can try again when the countdown ends and buzzers are open.';
  }
  else if (state?.phase === 'ANSWERING') { status = 'Someone is answering'; detail = 'Hold tight. Buzzers may reopen after the ruling.'; }
  else if (state?.paused) { status = 'Host paused'; detail = 'Take a breath. We will be right back.'; }
  else if (open && typingOnly) { status = 'Type first'; detail = `Buzzing opens in ${countdownSeconds((state?.question?.typingSeconds ?? 0) * 1000 - (state?.clueElapsedMs ?? 0))}s.`; }
  else if (open) { status = 'Buzz open'; detail = combined && !state?.submissionsClosed ? 'Type or buzz. Typing closes on the first buzz.' : 'Know it? Buzz, then answer out loud.'; }
  else if (state && ['QUESTION_CLOSED', 'ANSWER_REVEALED'].includes(state.phase)) { status = 'Question closed'; detail = 'Eyes on the TV. The next clue is coming.'; }

  function submit(event: FormEvent) {
    event.preventDefault();
    void join({ name: name.trim(), avatarId: avatar });
  }

  return <main className="phone-shell">
    <header className="phone-header"><Brand /><Connection connected={connected} /></header>
    {state && <div className="phone-quiz"><QuizName title={state.settings.title} id={state.quizId} /></div>}
    <SessionError />
    {!player ? <form className="panel join-form" onSubmit={submit}>
      <span className="eyebrow">YOUR BUZZER AWAITS</span><h1>Join the game</h1>
      <p>No account. Just a name and a little confidence.</p>
      <label>Your nickname{maxPlayerNameLength && ` (max ${maxPlayerNameLength} letters)`}<input autoComplete="nickname" maxLength={maxPlayerNameLength} required value={name}
        onChange={(event) => setName(event.target.value)} placeholder="What should we call you?" /></label>
      {full && <p className="notice" role="status">The game is full ({state?.serverSettings.maxPlayers} players maximum). Ask the host to remove an unused player.</p>}
      <fieldset><legend>Choose your avatar</legend><div className="avatar-picker">
        {avatars.map((id) => <button type="button" key={id} className={avatar === id ? 'selected' : ''}
          aria-label={`Choose ${id}`} aria-pressed={avatar === id} onClick={() => setAvatar(id)}><Avatar id={id} /></button>)}
      </div></fieldset>
      <button className="primary wide" disabled={!connected || !state || full || !name.trim()
        || name.trim().length > (maxPlayerNameLength ?? 0) || pending}>{pending ? 'Joining...' : `Join ${branding.name}`}</button>
      <p className="footnote">Keep this page open while you play.</p>
    </form> : <>
      <section className="panel player-profile"><Avatar id={player.avatarId} /><div><span className="eyebrow">YOU'RE IN</span><h1>{player.name}</h1></div>
        <div className="personal-score"><strong>{player.score.toLocaleString()}</strong>{state?.phase !== 'GAME_FINISHED' && <span>RANK {rank} OF {state?.playerCount ?? state?.players.length}</span>}</div></section>
      {state?.question?.mode !== 'buzzer' && state?.question && state.phase !== 'GAME_FINISHED' && state.phase !== 'TYPE_BUZZ_INTRO'
        && <TypedAnswer key={state.questionInstanceId} state={state} />}
      {(state?.question?.mode !== 'typed' || state?.phase === 'GAME_FINISHED') && <><section className={`buzzer-card ${answering ? 'is-answering' : ''}`}>
        <span className="eyebrow">{state?.phase === 'LOBBY' ? 'LOBBY' : state?.phase === 'STARTING' || state?.phase === 'NEXT_ROUND' ? 'GET READY' : `QUESTION ${(state?.questionIndex ?? 0) + 1} / ${state?.questionCount}`}</span>
        <h2 role="status">{status}</h2><p>{detail}</p>
        {buzzerQuestion && <button className="buzz-button" disabled={!canBuzz} onClick={() => { void buzz(); }}>
          <span>{answering ? 'FIRST!' : lockedOut && lockoutRemaining !== undefined && (open || state?.phase === 'ANSWERING')
            ? `${Math.ceil(lockoutRemaining / 1000)}s` : 'BUZZ'}</span><small>{canBuzz ? `+${state?.currentPoints} correct / −${wrongAnswerPenalty(state?.currentPoints ?? 0)} wrong` : 'Eyes on the big screen'}</small>
        </button>}
        {answering && <p className="frozen-points">+{state?.pointsAtBuzz} correct / −{wrongAnswerPenalty(state?.pointsAtBuzz ?? 0)} wrong / no answer countdown</p>}
      </section>
      {buzzerQuestion && <p className="footnote">Correct +points / Wrong -points<br />{state?.settings.lockoutSeconds
        ? `Wrong answer: ${state.settings.lockoutSeconds}s lockout, then try again.`
        : 'One attempt per question. Make it count.'}</p>}</>}
    </>}
  </main>;
}

function TypedAnswer({ state }: { state: Snapshot }) {
  const { connected, pending, submitAnswer, playerId } = useSession();
  const [answer, setAnswer] = useState('');
  const combined = state.question?.mode === 'type-and-buzz';
  const open = state.phase === 'QUESTION_OPEN' && !state.paused && !state.submissionsClosed;
  const remaining = countdownSeconds(questionTimerMs(state) - state.clueElapsedMs);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (state.questionInstanceId) void submitAnswer(answer, state.questionInstanceId);
  }
  if (state.phase === 'NEXT_ROUND') return <section className="panel typed-answer">
    <span className="eyebrow">GET READY</span>
    <h2 role="status">{connected ? `Next round: ${nextRoundCountdownText(state.nextRoundCountdownMs)}` : 'Reconnecting'}</h2>
    <p>{connected ? 'Watch the TV. Answering opens when the next question appears.' : 'Waiting to reconnect. Your score is saved on the server.'}</p>
  </section>;
  if (state.phase === 'REVIEW_GROUP' && state.reviewGroup) {
    const group = state.reviewGroup;
    const included = !!playerId && group.playerIds.includes(playerId);
    return <section className="panel typed-answer"><span className="eyebrow">{group.outcome === 'missing' ? 'ANSWER REVIEW' : 'FAST APPROVAL / GROUP RESULT'}</span>
      <h2 role="status">{connected ? 'Group results on TV' : 'Reconnecting'}</h2>
      <p>{!connected ? 'Waiting to reconnect. Your score is saved on the server.' : included
          ? `${group.outcome === 'correct' ? 'Correct' : group.outcome === 'missing' ? 'No answer' : 'Wrong'} / ${group.outcome === 'wrong' ? '' : '+'}${group.pointsByPlayer?.[playerId!] ?? group.points} points. Watch the TV.`
        : group.outcome === 'missing' ? 'Watch the TV for players who did not answer.' : 'Watch the TV as previously judged answers are shown in groups.'}</p>
    </section>;
  }
  if (state.phase === 'REVIEW') return <section className="panel typed-answer">
    <span className="eyebrow">ANSWER REVIEW</span>
    <h2 role="status">{connected ? 'Reviewing answers on TV' : 'Reconnecting'}</h2>
    <p>{connected ? 'Submissions are closed. Watch the TV for the current answer.' : 'Waiting to reconnect. Your score is saved on the server.'}</p>
  </section>;
  return <section className="panel typed-answer"><span className="eyebrow">{combined ? 'TYPE BEFORE THE FIRST BUZZ' : 'EVERYONE ANSWERS'} / {combined ? state.question?.fixedPoints : state.currentPoints} POINTS</span>
    <h2>{state.mySubmitted ? 'Answer submitted' : open ? 'Your answer' : state.paused ? 'Host paused' : 'Submissions closed'}</h2>
    {(state.phase === 'QUESTION_OPEN' || state.phase === 'QUESTION_CLOSED') && <p>Time remaining: {remaining}s</p>}
    {state.mySubmitted ? <p>Your answer is locked in. {combined && state.phase === 'QUESTION_OPEN' && !state.paused
      ? 'Buzz if eligible.' : 'Watch the TV for review.'}</p>
      : open ? <form onSubmit={submit}><label>Type your answer
        <input value={answer} maxLength={state.settings.maxAnswerLength} required
          onChange={(event) => setAnswer(event.target.value)} autoComplete="off" /></label>
        <p className="footnote">Wrong: −{wrongAnswerPenalty(combined ? state.question?.fixedPoints ?? 0 : state.currentPoints)} points. No answer: 0.</p>
        <p className="footnote">Maximum {state.settings.maxAnswerLength} characters. Your first submission is final.</p>
        <button className="primary wide" disabled={!connected || pending || !answer.trim()}>Submit answer</button></form>
        : <p>{state.paused ? 'Submissions resume when the host resumes the clue.' : 'Watch the TV for review.'}</p>}
  </section>;
}
