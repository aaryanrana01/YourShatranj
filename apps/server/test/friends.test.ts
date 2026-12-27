import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PublicGameState } from '@chess/shared';
import { createLogger } from '../src/logger.js';
import { buildServer } from '../src/server.js';
import { type Client, connect, http, register, testConfig, uniqueName, waitFor } from './helpers.js';

type Server = Awaited<ReturnType<typeof buildServer>>;

let server: Server;
let base: string;
const sockets: Client[] = [];
const log = createLogger('silent', false);

async function player(prefix: string) {
  const keys = await server.redis.keys('rl:*');
  if (keys.length) await server.redis.del(...keys);
  const account = await register(base, uniqueName(prefix));
  const socket = await connect(base, account.token);
  sockets.push(socket);
  return { ...account, socket };
}
type Player = Awaited<ReturnType<typeof player>>;

/** A plays B through a challenge link; returns the started game. */
async function friendGame(a: Player, b: Player, color: 'w' | 'b' | 'random' = 'w', rated = false) {
  const created = await a.socket.emitWithAck('challenge:create', { timeControl: '300+0', color, rated });
  if (!created.ok) throw new Error(created.message);
  const foundA = waitFor(a.socket, 'match:found');
  const accepted = await b.socket.emitWithAck('challenge:accept', { challengeId: created.data.id });
  if (!accepted.ok) throw new Error(accepted.message);
  const { gameId } = await foundA;
  expect(gameId).toBe(accepted.data.gameId);
  const joined = await a.socket.emitWithAck('game:join', { gameId });
  await b.socket.emitWithAck('game:join', { gameId });
  if (!joined.ok) throw new Error('join failed');
  return { challengeId: created.data.id, state: joined.data };
}

/** Plays 1.e4 e5 and has White resign, so the game is over and rematch buttons appear. */
async function finish(state: PublicGameState, a: Player, b: Player) {
  const white = state.white.id === a.user.id ? a : b;
  const black = white === a ? b : a;
  expect((await white.socket.emitWithAck('game:move', { gameId: state.id, uci: 'e2e4', ply: 0 })).ok).toBe(true);
  expect((await black.socket.emitWithAck('game:move', { gameId: state.id, uci: 'e7e5', ply: 1 })).ok).toBe(true);
  const over = waitFor(black.socket, 'game:state', (s) => s.status !== 'active');
  expect((await white.socket.emitWithAck('game:resign', { gameId: state.id })).ok).toBe(true);
  await over;
  return { white, black };
}

beforeAll(async () => {
  server = await buildServer(testConfig(), log);
  await server.redis.flushdb();
  const port = await server.start(0);
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  for (const s of sockets) s.disconnect();
  await server?.stop();
});

describe('play a friend by link', () => {
  it('starts a game with the chosen colour and settings, and the link works only once', async () => {
    const a = await player('host');
    const b = await player('friend');
    const created = await a.socket.emitWithAck('challenge:create', { timeControl: '300+0', color: 'b', rated: false });
    if (!created.ok) throw new Error(created.message);

    // Anyone with the link sees who invited them, even without logging in.
    const preview = await http(base, `/api/challenges/${created.data.id}`);
    expect(preview.status).toBe(200);
    expect(preview.body.creator.username).toBe(a.user.username);
    expect(preview.body.timeControl).toBe('300+0');

    const foundA = waitFor(a.socket, 'match:found');
    const foundB = waitFor(b.socket, 'match:found');
    const accepted = await b.socket.emitWithAck('challenge:accept', { challengeId: created.data.id });
    expect(accepted.ok).toBe(true);
    const [{ gameId }] = await Promise.all([foundA, foundB]);

    const state = await a.socket.emitWithAck('game:join', { gameId });
    if (!state.ok) throw new Error('join failed');
    expect(state.data.black.id).toBe(a.user.id); // the creator asked for Black
    expect(state.data.white.id).toBe(b.user.id);
    expect(state.data.rated).toBe(false);

    expect((await http(base, `/api/challenges/${created.data.id}`)).status).toBe(404);
    const c = await player('late');
    const again = await c.socket.emitWithAck('challenge:accept', { challengeId: created.data.id });
    expect(again.ok).toBe(false);
  });

  it("won't let you accept your own link, or make one while you're playing", async () => {
    const a = await player('self');
    const b = await player('busy');
    const created = await a.socket.emitWithAck('challenge:create', { timeControl: '600+0', color: 'random', rated: true });
    if (!created.ok) throw new Error(created.message);
    const own = await a.socket.emitWithAck('challenge:accept', { challengeId: created.data.id });
    expect(own.ok).toBe(false);
    if (!own.ok) expect(own.error).toBe('NOT_ALLOWED');

    await friendGame(a, b); // a is now in a game
    const whilePlaying = await a.socket.emitWithAck('challenge:create', { timeControl: '600+0', color: 'w', rated: false });
    expect(whilePlaying.ok).toBe(false);
    if (!whilePlaying.ok) expect(whilePlaying.error).toBe('ALREADY_IN_GAME');
  });

  it('two people opening the same link at once: exactly one gets the game', async () => {
    const host = await player('popular');
    const x = await player('x');
    const y = await player('y');
    const created = await host.socket.emitWithAck('challenge:create', { timeControl: '300+0', color: 'w', rated: false });
    if (!created.ok) throw new Error(created.message);
    const results = await Promise.all([
      x.socket.emitWithAck('challenge:accept', { challengeId: created.data.id }),
      y.socket.emitWithAck('challenge:accept', { challengeId: created.data.id }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it('only the creator can cancel, and a new link replaces the old one', async () => {
    const a = await player('cancel');
    const b = await player('other');
    const first = await a.socket.emitWithAck('challenge:create', { timeControl: '300+0', color: 'w', rated: false });
    if (!first.ok) throw new Error(first.message);
    const notYours = await b.socket.emitWithAck('challenge:cancel', { challengeId: first.data.id });
    expect(notYours.ok).toBe(false);

    const closed = waitFor(a.socket, 'challenge:closed');
    const second = await a.socket.emitWithAck('challenge:create', { timeControl: '180+2', color: 'b', rated: false });
    if (!second.ok) throw new Error(second.message);
    expect((await closed).challengeId).toBe(first.data.id);
    expect((await http(base, `/api/challenges/${first.data.id}`)).status).toBe(404);

    expect((await a.socket.emitWithAck('challenge:cancel', { challengeId: second.data.id })).ok).toBe(true);
    expect((await http(base, `/api/challenges/${second.data.id}`)).status).toBe(404);
  });

  it('accepting takes both players out of the matchmaking queue', async () => {
    const a = await player('queued');
    const b = await player('inviter');
    expect((await a.socket.emitWithAck('queue:join', { timeControl: '900+10' })).ok).toBe(true);
    const created = await b.socket.emitWithAck('challenge:create', { timeControl: '300+0', color: 'w', rated: false });
    if (!created.ok) throw new Error(created.message);
    const left = waitFor(a.socket, 'queue:left');
    expect((await a.socket.emitWithAck('challenge:accept', { challengeId: created.data.id })).ok).toBe(true);
    expect((await left).timeControl).toBe('900+10');
  });
});

describe('rematch', () => {
  it('first press offers, the second starts a new game with colours swapped', async () => {
    const a = await player('re');
    const b = await player('match');
    const { state } = await friendGame(a, b, 'w', true);
    const { white, black } = await finish(state, a, b);

    expect((await white.socket.emitWithAck('game:rematch:offer', { gameId: state.id })).ok).toBe(true);
    const seen = await black.socket.emitWithAck('game:join', { gameId: state.id });
    if (!seen.ok) throw new Error('join failed');
    expect(seen.data.rematchOffer).toBe('w');

    const foundW = waitFor(white.socket, 'match:found');
    const foundB = waitFor(black.socket, 'match:found');
    expect((await black.socket.emitWithAck('game:rematch:offer', { gameId: state.id })).ok).toBe(true);
    const [{ gameId: next }, { gameId: same }] = await Promise.all([foundW, foundB]);
    expect(same).toBe(next);
    expect(next).not.toBe(state.id);

    const fresh = await white.socket.emitWithAck('game:join', { gameId: next });
    if (!fresh.ok) throw new Error('join failed');
    expect(fresh.data.white.id).toBe(black.user.id);
    expect(fresh.data.black.id).toBe(white.user.id);
    expect(fresh.data.rated).toBe(true);
    expect(fresh.data.timeControl).toBe(state.timeControl);

    const old = await white.socket.emitWithAck('game:join', { gameId: state.id });
    if (!old.ok) throw new Error('join failed');
    expect(old.data.rematchGameId).toBe(next);
  });

  it('both pressing Rematch at the same instant starts exactly one game', async () => {
    const a = await player('twin');
    const b = await player('press');
    const { state } = await friendGame(a, b);
    await finish(state, a, b);
    const found = waitFor(a.socket, 'match:found');
    const results = await Promise.all([
      a.socket.emitWithAck('game:rematch:offer', { gameId: state.id }),
      b.socket.emitWithAck('game:rematch:offer', { gameId: state.id }),
    ]);
    // One press offers, the other accepts (or, if they cross, the later one is told the rematch already started).
    expect(results.filter((r) => r.ok).length).toBeGreaterThanOrEqual(1);
    const { gameId } = await found;
    const old = await a.socket.emitWithAck('game:join', { gameId: state.id });
    if (!old.ok) throw new Error('join failed');
    expect(old.data.rematchGameId).toBe(gameId);
    expect(await server.games.activeGameOf(a.user.id)).toBe(gameId);
    expect(await server.games.activeGameOf(b.user.id)).toBe(gameId);
  });

  it('is not possible during the game, and declining clears the offer', async () => {
    const a = await player('early');
    const b = await player('decline');
    const { state } = await friendGame(a, b);
    const during = await a.socket.emitWithAck('game:rematch:offer', { gameId: state.id });
    expect(during.ok).toBe(false);

    await finish(state, a, b);
    expect((await a.socket.emitWithAck('game:rematch:offer', { gameId: state.id })).ok).toBe(true);
    const cleared = waitFor(a.socket, 'game:state', (s) => s.id === state.id && s.rematchOffer === null);
    expect((await b.socket.emitWithAck('game:rematch:decline', { gameId: state.id })).ok).toBe(true);
    await cleared;

    const c = await player('stranger');
    const outsider = await c.socket.emitWithAck('game:rematch:offer', { gameId: state.id });
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) expect(outsider.error).toBe('NOT_YOUR_GAME');
  });
});
