/**
 * Permanent data lives in Postgres. Live games live in Redis while they are
 * played; when a game ends, the game row, its moves and both rating changes
 * are written here in one transaction.
 */
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const timeClassEnum = pgEnum('time_class', ['bullet', 'blitz', 'rapid']);
export const gameStatusEnum = pgEnum('game_status', ['active', 'ended', 'aborted']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 20 }).notNull().unique(),
  // Lower-cased copy so "Magnus" and "magnus" can't both register.
  usernameKey: varchar('username_key', { length: 20 }).notNull().unique(),
  // Null for accounts that only sign in with Google.
  passwordHash: text('password_hash'),
  // Google's permanent account id ("sub"). We store only this, not the email address.
  googleSub: varchar('google_sub', { length: 255 }).unique(),
  isBanned: boolean('is_banned').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ratings = pgTable(
  'ratings',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    timeClass: timeClassEnum('time_class').notNull(),
    rating: real('rating').notNull().default(1500),
    deviation: real('deviation').notNull().default(350),
    volatility: real('volatility').notNull().default(0.06),
    gamesPlayed: integer('games_played').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.timeClass] })],
);

export const games = pgTable(
  'games',
  {
    id: varchar('id', { length: 12 }).primaryKey(),
    whiteId: uuid('white_id')
      .notNull()
      .references(() => users.id),
    blackId: uuid('black_id')
      .notNull()
      .references(() => users.id),
    timeControl: varchar('time_control', { length: 10 }).notNull(),
    timeClass: timeClassEnum('time_class').notNull(),
    rated: boolean('rated').notNull().default(true),
    status: gameStatusEnum('status').notNull().default('active'),
    result: varchar('result', { length: 7 }).notNull().default('*'),
    endReason: varchar('end_reason', { length: 32 }),
    pgn: text('pgn'),
    finalFen: text('final_fen'),
    whiteRatingBefore: integer('white_rating_before'),
    whiteRatingAfter: integer('white_rating_after'),
    blackRatingBefore: integer('black_rating_before'),
    blackRatingAfter: integer('black_rating_after'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [index('games_white_idx').on(t.whiteId, t.endedAt), index('games_black_idx').on(t.blackId, t.endedAt)],
);

export const moves = pgTable(
  'moves',
  {
    gameId: varchar('game_id', { length: 12 })
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    ply: integer('ply').notNull(),
    uci: varchar('uci', { length: 5 }).notNull(),
    san: varchar('san', { length: 10 }).notNull(),
    clockMs: integer('clock_ms').notNull(),
  },
  // One row per (game, ply): a duplicate move is impossible at the database level.
  (t) => [primaryKey({ columns: [t.gameId, t.ply] })],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Only a SHA-256 hash is stored, so a leaked table can't be used to log in.
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    // All tokens from one login share a family; reuse of a rotated token revokes the family.
    familyId: uuid('family_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('refresh_family_idx').on(t.familyId)],
);

/**
 * Practice puzzles made from the user's own mistakes. A puzzle is the position
 * before a mistake, with the engine's best move as the answer. Puzzles come
 * back on a spaced-repetition schedule: solved ones wait longer each time,
 * failed ones return soon.
 */
export const puzzles = pgTable(
  'puzzles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fen: varchar('fen', { length: 100 }).notNull(),
    /** The engine's best move (UCI), the answer. */
    solution: varchar('solution', { length: 5 }).notNull(),
    /** What the user actually played in the game. */
    played: varchar('played', { length: 5 }).notNull(),
    /** The best move's evaluation for the side to move, in centipawns, used to judge other good answers. */
    solutionCp: integer('solution_cp').notNull(),
    classification: varchar('classification', { length: 10 }).notNull(),
    /** "vs bravo · 28 Dec 2026", shown on the puzzle. */
    sourceLabel: varchar('source_label', { length: 80 }).notNull(),
    /** This site's game id when the puzzle came from a game played here. */
    sourceGameId: varchar('source_game_id', { length: 12 }),
    /** Solved in a row; resets on a failure. Decides the next interval. */
    streak: integer('streak').notNull().default(0),
    attempts: integer('attempts').notNull().default(0),
    solvedCount: integer('solved_count').notNull().default(0),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull().defaultNow(),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Reviewing the same game twice must not create the same puzzle twice.
    uniqueIndex('puzzles_user_fen_unique').on(t.userId, t.fen),
    index('puzzles_due_idx').on(t.userId, t.dueAt),
  ],
);
