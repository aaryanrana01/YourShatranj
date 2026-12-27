import { customAlphabet } from 'nanoid';
import type { Redis } from 'ioredis';
import {
  type ChallengeCreateInput,
  type ChallengeInfo,
  type PlayerInfo,
  type TimeControlKey,
  parseTimeControl,
} from '@chess/shared';
import { GameError } from './game/errors.js';
import type { GameService } from './game/service.js';
import type { Logger } from './logger.js';
import type { Matchmaker } from './matchmaking.js';
import type { UserRepo } from './users.js';

/**
 * "Play a friend" links and rematches: the two ways a game starts without
 * the matchmaking queue.
 *
 * Redis keys:
 *   challenge:{id}         JSON ChallengeInfo, expires after CHALLENGE_TTL_SEC
 *   user:{userId}:challenge  the id of that user's open challenge (one per user)
 */

/** 10 URL-safe characters (~60 bits): links can't be guessed. */
const newChallengeId = customAlphabet('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-', 10);

export const CHALLENGE_TTL_SEC = 15 * 60;

const challengeKey = (id: string) => `challenge:${id}`;
const userChallengeKey = (userId: string) => `user:${userId}:challenge`;

/**
 * Takes a challenge exactly once: read it and delete it in one step, so two
 * friends opening the same link at the same moment can't both start a game.
 * Also clears the creator's "open challenge" pointer if it still points here.
 */
const TAKE_SCRIPT = `
local data = redis.call('GET', KEYS[1])
if not data then return false end
redis.call('DEL', KEYS[1])
if redis.call('GET', KEYS[2]) == ARGV[1] then redis.call('DEL', KEYS[2]) end
return data
`;

export interface ChallengeNotifier {
  /** A player was taken out of the matchmaking queue because a friend game started. */
  queueLeft(userId: string, timeControl: TimeControlKey): void;
}

export class ChallengeService {
  constructor(
    private readonly redis: Redis,
    private readonly games: GameService,
    private readonly users: UserRepo,
    private readonly matchmaker: Matchmaker,
    private readonly notify: ChallengeNotifier,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  /** Creates a link. Your previous open link, if any, stops working; its id is returned so other tabs can be told. */
  async create(
    user: { id: string; username: string },
    input: ChallengeCreateInput,
  ): Promise<{ info: ChallengeInfo; replaced: string | null }> {
    if (await this.games.activeGameOf(user.id)) {
      throw new GameError('ALREADY_IN_GAME', 'Finish your current game first');
    }
    const rating = await this.users.ratingFor(user.id, parseTimeControl(input.timeControl).timeClass);
    const info: ChallengeInfo = {
      id: newChallengeId(),
      creator: { id: user.id, username: user.username, rating },
      timeControl: input.timeControl,
      color: input.color,
      rated: input.rated,
      expiresAt: this.now() + CHALLENGE_TTL_SEC * 1000,
    };
    const previous = await this.redis.get(userChallengeKey(user.id));
    const tx = this.redis.multi();
    if (previous) tx.del(challengeKey(previous));
    await tx
      .set(challengeKey(info.id), JSON.stringify(info), 'EX', CHALLENGE_TTL_SEC)
      .set(userChallengeKey(user.id), info.id, 'EX', CHALLENGE_TTL_SEC)
      .exec();
    return { info, replaced: previous && previous !== info.id ? previous : null };
  }

  /** What the link page shows. Null if the link expired, was used or was cancelled. */
  async get(id: string): Promise<ChallengeInfo | null> {
    const raw = await this.redis.get(challengeKey(id));
    return raw ? (JSON.parse(raw) as ChallengeInfo) : null;
  }

  async cancel(userId: string, id: string): Promise<void> {
    const info = await this.get(id);
    if (!info) return; // already gone: nothing to do
    if (info.creator.id !== userId) throw new GameError('NOT_ALLOWED', 'Only the player who made this link can cancel it');
    await this.redis.eval(TAKE_SCRIPT, 2, challengeKey(id), userChallengeKey(userId), id);
  }

  /** The friend opened the link and pressed Accept: start the game for both. */
  async accept(user: { id: string; username: string }, id: string): Promise<{ gameId: string }> {
    const info = await this.get(id);
    if (!info) throw new GameError('NOT_FOUND', 'This link has expired or was already used');
    if (info.creator.id === user.id) throw new GameError('NOT_ALLOWED', "You can't accept your own challenge");
    if (await this.games.activeGameOf(user.id)) throw new GameError('ALREADY_IN_GAME', 'Finish your current game first');
    if (await this.games.activeGameOf(info.creator.id)) {
      throw new GameError('ALREADY_IN_GAME', `${info.creator.username} is playing another game right now`);
    }

    const raw = (await this.redis.eval(TAKE_SCRIPT, 2, challengeKey(id), userChallengeKey(info.creator.id), id)) as string | null;
    if (!raw) throw new GameError('NOT_FOUND', 'This link has expired or was already used');

    const timeClass = parseTimeControl(info.timeControl).timeClass;
    const creator: PlayerInfo = {
      id: info.creator.id,
      username: info.creator.username,
      rating: await this.users.ratingFor(info.creator.id, timeClass),
    };
    const friend: PlayerInfo = { id: user.id, username: user.username, rating: await this.users.ratingFor(user.id, timeClass) };
    const creatorIsWhite = info.color === 'random' ? Math.random() < 0.5 : info.color === 'w';
    const [white, black] = creatorIsWhite ? [creator, friend] : [friend, creator];

    const game = await this.games.createGame(white, black, info.timeControl, { rated: info.rated, keepColors: true });
    if (!game) {
      // One of them started another game a moment ago. Put the link back so it can be used later.
      const ttl = Math.max(1, Math.floor((info.expiresAt - this.now()) / 1000));
      await this.redis.set(challengeKey(id), raw, 'EX', ttl);
      throw new GameError('ALREADY_IN_GAME', 'One of you just started another game');
    }
    await this.leaveQueue(white.id, black.id);
    return { gameId: game.id };
  }

  /**
   * "Rematch" after a game. The first press records an offer; the second
   * (from the opponent) starts a new game with colours swapped, the same time
   * control and the same rated/casual setting.
   */
  async rematch(gameId: string, userId: string): Promise<void> {
    const offer = await this.games.offerRematch(gameId, userId);
    if (!offer.accepted) return;
    const old = offer.game;
    // Fresh ratings: the old game has usually been saved by now.
    const white: PlayerInfo = { ...old.black, rating: await this.users.ratingFor(old.black.id, old.timeClass) };
    const black: PlayerInfo = { ...old.white, rating: await this.users.ratingFor(old.white.id, old.timeClass) };
    let game = null;
    try {
      game = await this.games.createGame(white, black, old.timeControl, {
        rated: old.rated,
        keepColors: true,
        id: offer.newGameId,
      });
    } catch (err) {
      await this.games.cancelRematch(gameId, offer.newGameId).catch(() => {});
      throw err;
    }
    if (!game) {
      await this.games.cancelRematch(gameId, offer.newGameId);
      throw new GameError('ALREADY_IN_GAME', 'One of you is already playing another game');
    }
    await this.leaveQueue(white.id, black.id);
    this.log.info({ gameId: game.id, rematchOf: gameId }, 'rematch started');
  }

  /** Someone searching in the queue while a friend game starts shouldn't be matched as well. */
  private async leaveQueue(...userIds: string[]) {
    for (const id of userIds) {
      try {
        const tc = await this.matchmaker.leave(id);
        if (tc) this.notify.queueLeft(id, tc);
      } catch (err) {
        this.log.error({ err, userId: id }, 'leaving the queue failed');
      }
    }
  }
}
