import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { HostAction, Snapshot } from '../src/shared/protocol.js';
import type { HostMode, SimulationConfig } from './simulationConfig.js';

export class SimulationReport {
  constructor(private readonly directory = 'output') {}
  private readonly started = Date.now();
  private readonly closed = new Set<string>();
  private readonly latencies: number[] = [];
  private readonly pages = new Set<string>();
  readonly questions = new Set<number>();
  readonly counts = { submissions: 0, missing: 0, buzzes: 0, raceRejections: 0, unexpectedRejections: 0,
    privateReviews: 0, individualReviews: 0, buzzRulings: 0, correct: 0, wrong: 0 };

  observe(state: Snapshot) {
    if (state.phase === 'QUESTION_OPEN') this.questions.add(state.questionIndex);
    if (state.phase === 'QUESTION_CLOSED' && state.questionInstanceId && !this.closed.has(state.questionInstanceId)) {
      this.closed.add(state.questionInstanceId);
      this.counts.missing += state.hostSubmissions?.filter(entry => entry.answer === null).length ?? 0;
    }
    if (state.reviewGroup) this.pages.add(`${state.reviewGroup.id}:${state.reviewGroup.pageIndex}`);
  }

  command(action: HostAction, latency: number) {
    this.latencies.push(latency);
    if (action.type === 'judgeSubmission') this.counts.privateReviews++;
    if (action.type === 'judgeReview') this.counts.individualReviews++;
    if (action.type === 'judge') this.counts.buzzRulings++;
    if ('correct' in action) this.counts[action.correct ? 'correct' : 'wrong']++;
  }

  save(mode: HostMode, seed: number, config: SimulationConfig, count: number, state: Snapshot | undefined, error?: string) {
    const sorted = this.latencies.sort((a, b) => a - b);
    const report = {
      result: error === undefined ? 'PASS' : 'FAIL', error, mode, seed, config,
      startedAt: new Date(this.started).toISOString(), durationMs: Date.now() - this.started,
      quizId: state?.quizId, playersRequested: count, questionsOpened: this.questions.size,
      questionsTotal: state?.questionCount, lastPhase: state?.phase, groupPages: this.pages.size,
      ...this.counts, hostCommands: sorted.length,
      hostAckMs: sorted.length ? { mean: Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length),
        p95: sorted[Math.ceil(sorted.length * 0.95) - 1], max: sorted.at(-1) } : null,
      finalScores: state?.phase === 'GAME_FINISHED' && !error ? state.players.map(p => ({ name: p.name, score: p.score }))
        .sort((a, b) => b.score - a.score) : undefined,
    };
    const file = path.join(this.directory, `simulation-${this.started}-${process.pid}.json`);
    mkdirSync(this.directory, { recursive: true });
    writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
    console.log(`${report.result}: ${report.questionsOpened}/${report.questionsTotal ?? '?'} questions, ${report.submissions} submissions, ${report.buzzes} buzzes, ${report.privateReviews} private and ${report.individualReviews} individual reviews. Report: ${file}`);
  }
}