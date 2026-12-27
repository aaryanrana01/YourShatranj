import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { RETRY_AFTER_FAIL, normalizeFen, schedule } from '../src/puzzles.js';
import { buildServer } from '../src/server.js';
import { http, register, testConfig, uniqueName } from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

describe('puzzle schedule (spaced repetition)', () => {
  it('waits longer after each solve in a row', () => {
    const now = 1_000_000;
    const waits = [0, 1, 2, 3, 4, 5].map((streak) => schedule(streak, true, now).dueAt.getTime() - now);
    expect(waits).toEqual([1 * DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY, 35 * DAY]);
    expect(schedule(2, true, now).streak).toBe(3);
  });

  it('brings a missed puzzle back soon and resets the streak', () => {
    const next = schedule(4, false, 0);
    expect(next.streak).toBe(0);
    expect(next.dueAt.getTime()).toBe(RETRY_AFTER_FAIL);
  });

  it('ignores the move counters, so one position is one puzzle', () => {
    expect(normalizeFen('8/8/8/8/8/8/8/K6k w - - 37 80')).toBe('8/8/8/8/8/8/8/K6k w - - 0 1');
  });
});

describe('puzzles API', () => {
  type Server = Awaited<ReturnType<typeof buildServer>>;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = await buildServer(testConfig(), createLogger('silent', false));
    const port = await server.start(0);
    base = `http://127.0.0.1:${port}`;
  });
  afterAll(async () => {
    await server?.stop();
  });

  async function account() {
    const keys = await server.redis.keys('rl:*');
    if (keys.length) await server.redis.del(...keys);
    const a = await register(base, uniqueName('pz'));
    const call = (path: string, init: RequestInit = {}) =>
      http(base, `/api/puzzles${path}`, { ...init, headers: { Authorization: `Bearer ${a.token}`, ...(init.headers ?? {}) } });
    return { ...a, call };
  }

  const puzzle = (fen: string, solution: string, played: string) => ({
    fen,
    solution,
    played,
    solutionCp: 40,
    classification: 'mistake' as const,
    sourceLabel: 'vs test · 28 Dec 2026',
    sourceGameId: null,
  });

  it('saves puzzles once, skips repeats, and checks every move', async () => {
    const a = await account();
    const first = await a.call('', { method: 'POST', body: JSON.stringify({ puzzles: [puzzle(START, 'e2e4', 'f2f3'), puzzle(AFTER_E4_E5, 'g1f3', 'd1h5')] }) });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ saved: 2, skipped: 0 });

    // Same positions again (different move counters): nothing new.
    const again = await a.call('', { method: 'POST', body: JSON.stringify({ puzzles: [puzzle(START.replace('0 1', '5 9'), 'e2e4', 'f2f3')] }) });
    expect(again.body).toEqual({ saved: 0, skipped: 1 });

    const illegal = await a.call('', { method: 'POST', body: JSON.stringify({ puzzles: [puzzle(START, 'e2e5', 'f2f3')] }) });
    expect(illegal.status).toBe(400);
    const same = await a.call('', { method: 'POST', body: JSON.stringify({ puzzles: [puzzle(START, 'e2e4', 'e2e4')] }) });
    expect(same.status).toBe(400);

    const summary = await a.call('/summary');
    expect(summary.body).toMatchObject({ total: 2, due: 2, mastered: 0 });
  });

  it('needs a login', async () => {
    expect((await http(base, '/api/puzzles/summary')).status).toBe(401);
  });

  it('schedules the next review from each result', async () => {
    const a = await account();
    await a.call('', { method: 'POST', body: JSON.stringify({ puzzles: [puzzle(START, 'e2e4', 'f2f3'), puzzle(AFTER_E4_E5, 'g1f3', 'd1h5')] }) });

    const next = await a.call('/next');
    const id = next.body.puzzle.id as string;
    const solved = await a.call(`/${id}/result`, { method: 'POST', body: JSON.stringify({ solved: true }) });
    expect(solved.body.streak).toBe(1);
    expect(new Date(solved.body.dueAt).getTime() - Date.now()).toBeGreaterThan(DAY - 60_000);
    expect((await a.call('/summary')).body.due).toBe(1);

    const other = (await a.call('/next')).body.puzzle.id as string;
    expect(other).not.toBe(id);
    const failed = await a.call(`/${other}/result`, { method: 'POST', body: JSON.stringify({ solved: false }) });
    expect(failed.body.streak).toBe(0);
    expect(failed.body.attempts).toBe(1);

    // Nothing due now: the summary says when the next one is, and "practise anyway" still finds one.
    const summary = (await a.call('/summary')).body;
    expect(summary.due).toBe(0);
    expect(summary.nextDueAt).not.toBeNull();
    expect((await a.call('/next')).body.puzzle).toBeNull();
    expect((await a.call('/next?any=1')).body.puzzle.id).toBe(other);
  });

  it("keeps each player's puzzles private", async () => {
    const a = await account();
    const b = await account();
    await a.call('', { method: 'POST', body: JSON.stringify({ puzzles: [puzzle(START, 'e2e4', 'f2f3')] }) });
    const id = (await a.call('/next')).body.puzzle.id as string;
    expect((await b.call('/next')).body.puzzle).toBeNull();
    expect((await b.call(`/${id}/result`, { method: 'POST', body: JSON.stringify({ solved: true }) })).status).toBe(404);
    expect((await b.call(`/${id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await a.call(`/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await a.call('/summary')).body.total).toBe(0);
  });
});
