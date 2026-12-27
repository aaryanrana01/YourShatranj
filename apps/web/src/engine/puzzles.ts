import type { PuzzleInput } from '@chess/shared';
import { LICHESS_PARAMS, type ReviewSummary, winPercent } from './review';

/**
 * Turning a reviewed game into practice puzzles, and judging an answer.
 * Pure functions, so they are easy to test.
 */

/** An answer counts when it keeps almost all of the best move's winning chances: the same bar as a "good" move. */
export const ACCEPT_WIN_DROP = 5;

/**
 * One puzzle for every mistake or blunder that `color` made: the position
 * before the move, the engine's best move as the answer, and what was played.
 * `fensBefore[i]` is the position before move i.
 */
export function puzzlesFromReview(
  review: ReviewSummary,
  fensBefore: string[],
  color: 'w' | 'b',
  source: { label: string; gameId: string | null },
): PuzzleInput[] {
  const out: PuzzleInput[] = [];
  for (const m of review.moves) {
    const mover = m.ply % 2 === 0 ? 'w' : 'b';
    if (mover !== color) continue;
    if (m.classification !== 'mistake' && m.classification !== 'blunder') continue;
    if (!m.bestMove || m.bestMove === m.uci) continue;
    const fen = fensBefore[m.ply];
    if (!fen) continue;
    const moverCp = mover === 'w' ? m.cpBefore : -m.cpBefore;
    out.push({
      fen,
      solution: m.bestMove,
      played: m.uci,
      solutionCp: Math.round(Math.max(-100_000, Math.min(100_000, moverCp))),
      classification: m.classification,
      sourceLabel: source.label.slice(0, 80),
      sourceGameId: source.gameId,
    });
  }
  return out;
}

/**
 * Is a different answer as good as the engine's? Both evaluations are for the
 * side solving the puzzle. Compared in winning chances, like the review, so a
 * small slip in a won position still passes while a real drop doesn't.
 */
export function judgeAnswer(solutionCp: number, answerCp: number): { accepted: boolean; winDrop: number } {
  const before = winPercent(solutionCp, LICHESS_PARAMS.winSlope);
  const after = winPercent(answerCp, LICHESS_PARAMS.winSlope);
  const winDrop = Math.max(0, before - after);
  return { accepted: winDrop < ACCEPT_WIN_DROP, winDrop };
}

/** "vs bravo · 28 Dec 2026" from PGN headers (Date is "2026.12.28"; "?" parts are unknown). */
export function sourceLabel(opponent: string, pgnDate: string | undefined): string {
  const parts = (pgnDate ?? '').split('.').map(Number);
  const [y, mo, d] = parts;
  let date = '';
  if (y && mo && d && !Number.isNaN(y + mo + d)) {
    date = new Date(Date.UTC(y, mo - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  return (date ? `vs ${opponent} · ${date}` : `vs ${opponent}`).slice(0, 80);
}
