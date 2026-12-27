import { Chess } from 'chess.js';
import { and, asc, count, eq, gt, lte, min, sql } from 'drizzle-orm';
import type { PuzzleInfo, PuzzleInput, PuzzleSummary } from '@chess/shared';
import type { Db } from './db/index.js';
import { puzzles } from './db/schema.js';
import { GameError } from './game/errors.js';

/** Most puzzles one account may keep. Old ones can be deleted to make room. */
export const MAX_PUZZLES_PER_USER = 1000;

/** Streak at which a puzzle counts as "mastered" in the summary. */
export const MASTERED_STREAK = 3;

const DAY = 24 * 60 * 60 * 1000;
/** Waits after solving: 1st solve → 1 day, then 3, 7, 16, 35 days. */
const INTERVALS = [1 * DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY];
/** A failed puzzle comes back soon, while the idea is fresh. */
export const RETRY_AFTER_FAIL = 10 * 60 * 1000;

/**
 * Spaced repetition (the Leitner idea): every solve in a row pushes the next
 * review further away; a miss starts the streak again.
 */
export function schedule(streak: number, solved: boolean, now: number): { streak: number; dueAt: Date } {
  if (!solved) return { streak: 0, dueAt: new Date(now + RETRY_AFTER_FAIL) };
  const next = streak + 1;
  const wait = INTERVALS[Math.min(next, INTERVALS.length) - 1]!;
  return { streak: next, dueAt: new Date(now + wait) };
}

/**
 * Keeps only the board, side to move, castling and en passant parts of a FEN.
 * The move counters don't change the puzzle, and dropping them lets the same
 * position from two games count as one puzzle.
 */
export function normalizeFen(fen: string): string {
  return `${fen.trim().split(/\s+/).slice(0, 4).join(' ')} 0 1`;
}

/** The server checks every puzzle itself: a real position, and both moves legal in it. */
export function checkPuzzle(input: PuzzleInput): { fen: string } {
  let chess: Chess;
  try {
    chess = new Chess(normalizeFen(input.fen));
  } catch {
    throw new GameError('VALIDATION', 'Not a valid position');
  }
  if (chess.isGameOver()) throw new GameError('VALIDATION', 'The game is already over in this position');
  const legal = (uci: string) => {
    try {
      new Chess(chess.fen()).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      return true;
    } catch {
      return false;
    }
  };
  if (!legal(input.solution) || !legal(input.played)) throw new GameError('VALIDATION', 'A move is not legal in this position');
  if (input.solution === input.played) throw new GameError('VALIDATION', 'The answer is the move that was played');
  return { fen: chess.fen() };
}

function toInfo(row: typeof puzzles.$inferSelect): PuzzleInfo {
  return {
    id: row.id,
    fen: row.fen,
    solution: row.solution,
    played: row.played,
    solutionCp: row.solutionCp,
    classification: row.classification as PuzzleInfo['classification'],
    sourceLabel: row.sourceLabel,
    sourceGameId: row.sourceGameId,
    streak: row.streak,
    attempts: row.attempts,
    solvedCount: row.solvedCount,
    dueAt: row.dueAt.toISOString(),
  };
}

export class PuzzleRepo {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  /** Saves new puzzles; ones already saved (same position) are skipped. */
  async save(userId: string, inputs: PuzzleInput[]): Promise<{ saved: number; skipped: number }> {
    const rows = inputs.map((p) => ({
      userId,
      fen: checkPuzzle(p).fen,
      solution: p.solution,
      played: p.played,
      solutionCp: p.solutionCp,
      classification: p.classification,
      sourceLabel: p.sourceLabel,
      sourceGameId: p.sourceGameId,
    }));
    const [{ n } = { n: 0 }] = await this.db.select({ n: count() }).from(puzzles).where(eq(puzzles.userId, userId));
    if (n + rows.length > MAX_PUZZLES_PER_USER) {
      throw new GameError('NOT_ALLOWED', `You can keep up to ${MAX_PUZZLES_PER_USER} puzzles. Delete some old ones first.`);
    }
    const inserted = await this.db
      .insert(puzzles)
      .values(rows)
      .onConflictDoNothing({ target: [puzzles.userId, puzzles.fen] })
      .returning({ id: puzzles.id });
    return { saved: inserted.length, skipped: rows.length - inserted.length };
  }

  async summary(userId: string): Promise<PuzzleSummary> {
    const now = new Date(this.now());
    const [row] = await this.db
      .select({
        total: count(),
        due: sql<number>`count(*) filter (where ${puzzles.dueAt} <= ${now})`.mapWith(Number),
        mastered: sql<number>`count(*) filter (where ${puzzles.streak} >= ${MASTERED_STREAK})`.mapWith(Number),
      })
      .from(puzzles)
      .where(eq(puzzles.userId, userId));
    const [next] = await this.db
      .select({ at: min(puzzles.dueAt) })
      .from(puzzles)
      .where(and(eq(puzzles.userId, userId), gt(puzzles.dueAt, now)));
    return {
      total: row?.total ?? 0,
      due: row?.due ?? 0,
      mastered: row?.mastered ?? 0,
      nextDueAt: (row?.due ?? 0) === 0 && next?.at ? new Date(next.at).toISOString() : null,
    };
  }

  /** The puzzle that has waited longest. With `any`, the soonest one even if it isn't due yet ("practise anyway"). */
  async next(userId: string, any = false): Promise<PuzzleInfo | null> {
    const now = new Date(this.now());
    const where = any ? eq(puzzles.userId, userId) : and(eq(puzzles.userId, userId), lte(puzzles.dueAt, now));
    const [row] = await this.db.select().from(puzzles).where(where).orderBy(asc(puzzles.dueAt)).limit(1);
    return row ? toInfo(row) : null;
  }

  /**
   * Records the first try at a puzzle and schedules its next review. The row
   * is locked while the new streak is worked out, so two quick answers can't
   * both build on the same old streak.
   */
  async record(userId: string, id: string, solved: boolean): Promise<PuzzleInfo> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(puzzles)
        .where(and(eq(puzzles.id, id), eq(puzzles.userId, userId)))
        .for('update');
      if (!row) throw new GameError('NOT_FOUND', 'Puzzle not found');
      const now = this.now();
      const next = schedule(row.streak, solved, now);
      const [updated] = await tx
        .update(puzzles)
        .set({
          streak: next.streak,
          dueAt: next.dueAt,
          attempts: row.attempts + 1,
          solvedCount: row.solvedCount + (solved ? 1 : 0),
          lastAttemptAt: new Date(now),
        })
        .where(eq(puzzles.id, id))
        .returning();
      return toInfo(updated!);
    });
  }

  async remove(userId: string, id: string): Promise<boolean> {
    const deleted = await this.db
      .delete(puzzles)
      .where(and(eq(puzzles.id, id), eq(puzzles.userId, userId)))
      .returning({ id: puzzles.id });
    return deleted.length > 0;
  }
}
