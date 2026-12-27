import type {
  ChallengeCreateInput,
  ChallengeRefInput,
  DrawRespondInput,
  GameRefInput,
  MoveInput,
  QueueJoinInput,
} from './schemas.js';
import type { Ack, ChallengeInfo, GameMovedEvent, PublicGameState } from './types.js';
import type { TimeControlKey } from './timeControls.js';

/**
 * Typed socket events. Socket.IO uses these maps on both client and server,
 * so renaming an event or a field is a compile error on both sides.
 */
export interface ClientToServerEvents {
  'queue:join': (input: QueueJoinInput, ack: (res: Ack<{ joinedAt: number }>) => void) => void;
  'queue:leave': (ack: (res: Ack) => void) => void;
  'game:join': (input: GameRefInput, ack: (res: Ack<PublicGameState>) => void) => void;
  'game:move': (input: MoveInput, ack: (res: Ack<{ ply: number }>) => void) => void;
  'game:resign': (input: GameRefInput, ack: (res: Ack) => void) => void;
  'game:abort': (input: GameRefInput, ack: (res: Ack) => void) => void;
  'game:draw:offer': (input: GameRefInput, ack: (res: Ack) => void) => void;
  'game:draw:respond': (input: DrawRespondInput, ack: (res: Ack) => void) => void;
  'game:claim-win': (input: GameRefInput, ack: (res: Ack) => void) => void;
  /** After a game: offer a rematch, or accept the opponent's offer. */
  'game:rematch:offer': (input: GameRefInput, ack: (res: Ack) => void) => void;
  /** Withdraw your rematch offer, or turn down the opponent's. */
  'game:rematch:decline': (input: GameRefInput, ack: (res: Ack) => void) => void;
  /** Create a "play a friend" link (replaces your previous one). */
  'challenge:create': (input: ChallengeCreateInput, ack: (res: Ack<ChallengeInfo>) => void) => void;
  'challenge:cancel': (input: ChallengeRefInput, ack: (res: Ack) => void) => void;
  /** Accept a friend's link; the game starts for both of you (match:found). */
  'challenge:accept': (input: ChallengeRefInput, ack: (res: Ack<{ gameId: string }>) => void) => void;
}

export interface ServerToClientEvents {
  'match:found': (data: { gameId: string }) => void;
  'queue:left': (data: { timeControl: TimeControlKey | null }) => void;
  /** Your open challenge link stopped working: you cancelled it or made a new one (maybe in another tab). */
  'challenge:closed': (data: { challengeId: string }) => void;
  'game:state': (state: PublicGameState) => void;
  'game:moved': (event: GameMovedEvent) => void;
  /** Server-initiated ping; the client acks so the server can measure round-trip time. */
  'srv:ping': (serverTime: number, ack: () => void) => void;
}
