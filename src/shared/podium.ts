export const fanfare = '/media/shared/fanfare.mp3';
export const winnerFanfare = '/media/shared/fanfare-winner.mp3';

export const podiumDefaults = {
  podiumFanfare: fanfare as string | null,
  podiumWinnerFanfare: winnerFanfare as string | null,
  podiumIntroSeconds: 2,
  podiumFanfareGapSeconds: 0.35,
  podiumMusicDelaySeconds: 2,
  podiumLeaderboardDelaySeconds: 2,
  podiumMusicVolume: 1,
  podiumFanfareVolume: 1,
};

export interface PodiumCue {
  rank: number;
  atMs: number;
  sound: string | null;
}

export interface PodiumTimeline {
  cues: PodiumCue[];
  musicStartMs: number;
  completeMs: number;
}

/** Scores are in leaderboard order. Tied players appear on the same beat. */
export function podiumTimeline(scores: number[], durations: Record<string, number> = {}, settings = podiumDefaults): PodiumTimeline {
  const cues: PodiumCue[] = [];
  let atMs = Math.round(settings.podiumIntroSeconds * 1000);
  const gapMs = Math.round(settings.podiumFanfareGapSeconds * 1000);
  for (let rank = Math.min(3, scores.length); rank >= 1; rank--) {
    if (rank > 1 && scores[rank - 1] === scores[rank - 2]) continue;
    const sound = rank === 1 ? settings.podiumWinnerFanfare : settings.podiumFanfare;
    const seconds = sound ? durations[sound] ?? 0 : 0;
    cues.push({ rank, atMs, sound: seconds > 0 ? sound : null });
    const durationMs = Math.ceil(seconds * 1000);
    atMs += durationMs;
    if (rank !== 1) atMs += durationMs ? gapMs : Math.max(2000, gapMs);
  }
  const musicStartMs = atMs + Math.round(settings.podiumMusicDelaySeconds * 1000);
  return { cues, musicStartMs, completeMs: musicStartMs + Math.round(settings.podiumLeaderboardDelaySeconds * 1000) };
}

export function currentPodiumCue(timeline: PodiumTimeline, elapsed: number) {
  if (elapsed >= timeline.completeMs) return undefined;
  return timeline.cues.filter(cue => cue.atMs <= elapsed).at(-1);
}