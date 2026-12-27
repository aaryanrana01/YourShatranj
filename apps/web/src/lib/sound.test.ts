import { describe, expect, it } from 'vitest';
import { soundFor } from '../components/Board';
import { classifyMove } from './sound';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('move sounds', () => {
  it('tells a plain move, a capture, castling, check and promotion apart', () => {
    expect(classifyMove(START, 'e2e4')).toBe('move');
    expect(classifyMove('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2', 'e4d5')).toBe('capture');
    expect(classifyMove('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1')).toBe('castle');
    expect(classifyMove('4k3/8/8/8/8/8/8/4K2R w K - 0 1', 'h1h8')).toBe('check');
    expect(classifyMove('8/P6k/8/8/8/8/8/K7 w - - 0 1', 'a7a8q')).toBe('promote');
  });

  it('prefers check over capture', () => {
    // Rook takes on e8 with check.
    expect(classifyMove('k3r3/8/8/8/8/8/8/K3R3 w - - 0 1', 'e1e8')).toBe('check');
  });

  it('treats a bad move as a plain move instead of failing', () => {
    expect(classifyMove(START, 'e2e5')).toBe('move');
    expect(classifyMove('not a fen', 'e2e4')).toBe('move');
  });

  it('uses the last move only when it really leads to the new position', () => {
    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    expect(soundFor(START, afterE4, { from: 'e2', to: 'e4' })).toBe('move');
    // Jumping straight to a position with check (e.g. clicking a move in the list): judged from the new position.
    const scholarsMate = 'r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4';
    expect(soundFor(START, scholarsMate, { from: 'h5', to: 'f7' })).toBe('check');
  });

  it('recognises an underpromotion as the move that was played', () => {
    expect(soundFor('8/P6k/8/8/8/8/8/K7 w - - 0 1', 'N7/7k/8/8/8/8/8/K7 b - - 0 1', { from: 'a7', to: 'a8' })).toBe('promote');
  });
});
