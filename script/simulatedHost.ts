import type { HostAction, Snapshot } from '../src/shared/protocol.js';
import type { HostMode, SimulationConfig } from './simulationConfig.js';

export interface HostStep {
  action: HostAction | 'finish';
  delayMs: number;
}

/** Decide once per revision. Never advance server-owned timers or judge missing answers. */
export function planHostStep(state: Snapshot, mode: HostMode, config: SimulationConfig, random: () => number,
  typedCorrect: (playerId: string) => boolean): HostStep | null {
  const automatic = mode === 'automatic';
  const step = (action: HostAction, seconds: number) => ({ action, delayMs: seconds * 1000 });
  switch (state.phase) {
    case 'LOBBY':
      if (!automatic) return null;
      return state.startupStep === 'welcome' ? step({ type: 'nextStartup' }, config.welcomeSeconds)
        : step({ type: 'start' }, config.lobbySeconds);
    case 'ANSWERING':
      return step({ type: 'judge', correct: random() < config.buzzCorrectProbability },
        config.buzzRulingMinSeconds + random() * (config.buzzRulingMaxSeconds - config.buzzRulingMinSeconds));
    case 'QUESTION_CLOSED': {
      if (state.question?.mode === 'buzzer') return automatic ? step({ type: 'reveal' }, 0) : null;
      const entries = (state.hostSubmissions ?? []).filter(entry => entry.answer !== null);
      // Base the quota on the whole roster, not the shrinking unjudged subset.
      const individual = config.reviewMode === 'fast' ? 0 : config.reviewMode === 'individual' ? entries.length
        : Math.min(config.maxIndividualReviews, Math.ceil(entries.length * (100 - config.privateApprovalPercent) / 100));
      const pending = entries.filter(entry => entry.correct === null);
      if (pending.length > individual) {
        return { action: { type: 'judgeSubmission', playerId: pending[0].playerId, correct: typedCorrect(pending[0].playerId) },
          delayMs: config.privateApprovalDelayMs };
      }
      return automatic ? step({ type: 'startReview' }, config.answerRevealSeconds) : null;
    }
    case 'REVIEW':
      return state.review?.correct === null && state.review.answer !== null && !state.reviewResultId
        ? step({ type: 'judgeReview', correct: typedCorrect(state.review.playerId) }, config.individualReviewSeconds) : null;
    case 'REVIEW_COMPLETE':
      return automatic ? step({ type: 'reveal' }, 0) : null;
    case 'ANSWER_REVEALED':
      return automatic ? step({ type: 'next' }, config.answerRevealSeconds) : null;
    case 'GAME_FINISHED':
      if (!state.podium || state.endGameElapsedMs == null) throw new Error('Missing podium timeline');
      return { action: 'finish', delayMs: Math.max(0, state.podium.completeMs + config.leaderboardSeconds * 1000 - state.endGameElapsedMs) };
    default:
      return null;
  }
}

export function phaseBudgetMs(state: Snapshot) {
  if (state.phase === 'QUESTION_OPEN') {
    return Math.max(0, ((state.question?.timerSeconds ?? state.settings.questionTimerSeconds)
      + (state.question?.typingSeconds ?? 0)) * 1000 - state.clueElapsedMs);
  }
  return state.mediaFinishRemainingMs ?? state.typeBuzzIntroMs ?? state.startCountdownMs ?? state.nextRoundCountdownMs
    ?? state.reviewGroup?.remainingMs ?? state.reviewRemainingMs ?? state.buzzResult?.remainingMs ?? 0;
}