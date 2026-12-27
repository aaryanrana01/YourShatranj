import { describe, expect, it } from 'vitest';
import { judgeAnswer, puzzlesFromReview, sourceLabel } from './puzzles';
import type { ReviewSummary, ReviewedMove } from './review';

const move = (ply: number, classification: ReviewedMove['classification'], extra: Partial<ReviewedMove> = {}): ReviewedMove => ({
  ply,
  uci: 'a2a3',
  san: 'a3',
  bestMove: 'e2e4',
  cpBefore: 30,
  cpAfter: -200,
  winDrop: 20,
  accuracy: 40,
  classification,
  ...extra,
});

const review = (moves: ReviewedMove[]): ReviewSummary => ({
  moves,
  accuracy: { w: 80, b: 80 },
  counts: { w: {} as never, b: {} as never },
});

describe('puzzles from a review', () => {
  const fens = ['fen0', 'fen1', 'fen2', 'fen3', 'fen4'];

  it("takes only the chosen player's mistakes and blunders", () => {
    const r = review([move(0, 'blunder'), move(1, 'blunder'), move(2, 'inaccuracy'), move(3, 'good'), move(4, 'mistake')]);
    const white = puzzlesFromReview(r, fens, 'w', { label: 'vs x', gameId: null });
    expect(white.map((p) => p.fen)).toEqual(['fen0', 'fen4']);
    expect(white[0]).toMatchObject({ solution: 'e2e4', played: 'a2a3', classification: 'blunder', solutionCp: 30 });
    const black = puzzlesFromReview(r, fens, 'b', { label: 'vs x', gameId: null });
    expect(black.map((p) => p.fen)).toEqual(['fen1']);
  });

  it("stores the evaluation from the solver's side", () => {
    const r = review([move(1, 'mistake', { cpBefore: -150 })]);
    expect(puzzlesFromReview(r, fens, 'b', { label: 'vs x', gameId: null })[0]!.solutionCp).toBe(150);
  });

  it('skips moves without an engine answer, or where the answer is the move played', () => {
    const r = review([move(0, 'blunder', { bestMove: null }), move(2, 'blunder', { bestMove: 'a2a3' })]);
    expect(puzzlesFromReview(r, fens, 'w', { label: 'vs x', gameId: null })).toHaveLength(0);
  });
});

describe('judging an answer', () => {
  it('accepts a different move that keeps the advantage', () => {
    expect(judgeAnswer(300, 280).accepted).toBe(true);
    expect(judgeAnswer(9_500, 9_300).accepted).toBe(true); // a slower mate is still winning
  });

  it('rejects a move that gives the advantage away', () => {
    expect(judgeAnswer(150, -100).accepted).toBe(false);
    expect(judgeAnswer(0, -250).accepted).toBe(false);
  });
});

describe('source label', () => {
  it('formats the PGN date and copes with unknown parts', () => {
    expect(sourceLabel('bravo', '2026.12.28')).toBe('vs bravo · 28 Dec 2026');
    expect(sourceLabel('bravo', '????.??.??')).toBe('vs bravo');
    expect(sourceLabel('bravo', undefined)).toBe('vs bravo');
  });
});
