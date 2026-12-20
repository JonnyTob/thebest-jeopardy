import { readFileSync } from 'node:fs';
import { z } from 'zod';

const probability = z.number().min(0).max(1);
const delay = z.number().min(0).max(600);
const configSchema = z.strictObject({
  reviewMode: z.enum(['fast', 'individual', 'mixed']),
  submissionProbability: probability,
  buzzProbability: probability,
  buzzCorrectProbability: probability,
  reviewCorrectProbability: probability,
  privateApprovalPercent: z.number().min(0).max(100),
  maxIndividualReviews: z.int().min(0).max(100),
  privateApprovalDelayMs: z.int().min(0).max(60000),
  welcomeSeconds: delay,
  lobbySeconds: delay,
  buzzRulingMinSeconds: delay,
  buzzRulingMaxSeconds: delay,
  individualReviewSeconds: delay,
  answerRevealSeconds: delay,
  leaderboardSeconds: delay,
  stallTimeoutSeconds: z.number().min(1).max(3600),
}).refine(c => c.buzzRulingMaxSeconds >= c.buzzRulingMinSeconds, 'Maximum buzz delay must be at least the minimum');

export type SimulationConfig = z.infer<typeof configSchema>;
export type HostMode = 'automatic' | 'review';

export function loadSimulationConfig(reviewMode?: string): SimulationConfig {
  const config = JSON.parse(readFileSync(new URL('../simulation.json', import.meta.url), 'utf8'));
  return configSchema.parse(reviewMode === undefined ? config : { ...config, reviewMode });
}

// Separate streams for scheduling, player plans and host rulings.
export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}