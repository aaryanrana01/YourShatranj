import { useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard } from 'react-chessboard';
import { Chess, type Square } from 'chess.js';
import { ANIMATION_MS, useBoardTheme, useSettings } from '../lib/settings';
import { classifyMove, playSound } from '../lib/sound';

type Arrow = [Square, Square, string?];
type PieceCode = 'wP' | 'wB' | 'wN' | 'wR' | 'wQ' | 'wK' | 'bP' | 'bB' | 'bN' | 'bR' | 'bQ' | 'bK';

export interface BoardProps {
  id: string;
  fen: string;
  orientation?: 'white' | 'black';
  /** Which side the user may move: a colour, 'both' (analysis), or null (view only). */
  movable: 'w' | 'b' | 'both' | null;
  /** Called with a UCI move ("e2e4", "e7e8q"); return true if it was accepted. */
  onMove: (uci: string) => boolean;
  lastMove?: { from: string; to: string } | null;
  arrows?: Arrow[];
  /** Let the player queue one move during the opponent's turn. */
  premoves?: boolean;
  /** A small badge in the corner of a square, e.g. a review's "??" on the move just played. */
  badge?: { square: string; node: React.ReactNode } | null;
  /** Play move sounds when the position changes (default on; still obeys the sound setting). */
  sounds?: boolean;
}

function safeChess(fen: string): Chess | null {
  try {
    return new Chess(fen);
  } catch {
    return null;
  }
}

/**
 * Chessboard with drag-and-drop AND click-to-move, legal-move hints, a
 * promotion picker, and premoves. Moves are checked with chess.js before
 * being handed on, so an illegal drop snaps straight back.
 */
export function Board({ id, fen, orientation = 'white', movable, onMove, lastMove, arrows, premoves, badge, sounds = true }: BoardProps) {
  const theme = useBoardTheme();
  const { coordinates, legalMoves, animation, autoQueen } = useSettings();
  const chess = useMemo(() => safeChess(fen), [fen]);
  const turn = chess?.turn() ?? 'w';
  const [selected, setSelected] = useState<Square | null>(null);
  const [promotion, setPromotion] = useState<{ from: Square; to: Square } | null>(null);
  const [premove, setPremove] = useState<{ from: Square; to: Square } | null>(null);

  // A new position clears the selection; it may also make a queued premove playable.
  useEffect(() => {
    setSelected(null);
    setPromotion(null);
    if (!premove || !chess || movable === null || movable === 'both' || turn !== movable) return;
    const pm = premove;
    setPremove(null);
    const moving = chess.get(pm.from);
    const isPromo = moving?.type === 'p' && (pm.to[1] === '8' || pm.to[1] === '1');
    const uci = `${pm.from}${pm.to}${isPromo ? 'q' : ''}`;
    if (isLegal(chess, uci)) onMove(uci);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen]);

  // A sound for every new position (not for the first one shown).
  const prevFen = useRef<string | null>(null);
  useEffect(() => {
    const before = prevFen.current;
    prevFen.current = fen;
    if (!sounds || before === null || before === fen) return;
    playSound(soundFor(before, fen, lastMove));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen]);

  const mayMoveColor = (color: 'w' | 'b', allowPremove: boolean) => {
    if (movable === null) return false;
    if (movable === 'both') return color === turn;
    if (color !== movable) return false;
    return color === turn || (allowPremove && !!premoves);
  };

  const targets = useMemo(() => {
    if (!chess || !selected) return [] as Square[];
    return chess.moves({ square: selected, verbose: true }).map((m) => m.to as Square);
  }, [chess, selected]);

  function isLegal(c: Chess, uci: string): boolean {
    const probe = new Chess(c.fen());
    try {
      probe.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      return true;
    } catch {
      return false;
    }
  }

  function isPromotionMove(from: Square, to: Square): boolean {
    const piece = chess?.get(from);
    return piece?.type === 'p' && (to[1] === '8' || to[1] === '1');
  }

  /** Common path for drag and click. Returns true if the move was played or queued. */
  function attempt(from: Square, to: Square, promo?: string): boolean {
    if (!chess) return false;
    const piece = chess.get(from);
    if (!piece) return false;
    if (piece.color !== turn) {
      // Not this side's turn: queue a premove if allowed.
      if (mayMoveColor(piece.color, true)) {
        setPremove({ from, to });
        return true;
      }
      return false;
    }
    const uci = `${from}${to}${promo ?? ''}`;
    if (!isLegal(chess, uci)) return false;
    return onMove(uci);
  }

  function handleDrop(from: Square, to: Square, piece?: string): boolean {
    setSelected(null);
    // With auto-queen the board hands over the promoted piece ("wQ") here instead of asking.
    const promo = isPromotionMove(from, to) ? (piece?.[1]?.toLowerCase() ?? 'q') : undefined;
    return attempt(from, to, promo);
  }

  function handleSquareClick(square: Square) {
    if (!chess) return;
    if (selected && targets.includes(square)) {
      if (isPromotionMove(selected, square)) {
        if (autoQueen) {
          attempt(selected, square, 'q');
          setSelected(null);
        } else {
          setPromotion({ from: selected, to: square });
        }
        return;
      }
      attempt(selected, square);
      setSelected(null);
      return;
    }
    const piece = chess.get(square);
    if (piece && mayMoveColor(piece.color, false)) setSelected(square);
    else {
      setSelected(null);
      if (premove) setPremove(null); // clicking elsewhere cancels a premove
    }
  }

  function handlePromotionSelect(piece?: string, from?: Square, to?: Square): boolean {
    const src = from ?? promotion?.from;
    const dst = to ?? promotion?.to;
    setPromotion(null);
    setSelected(null);
    if (!piece || !src || !dst) return false;
    return attempt(src, dst, piece[1]!.toLowerCase());
  }

  const squareStyles = useMemo(() => {
    const styles: Record<string, React.CSSProperties> = {};
    if (lastMove) {
      styles[lastMove.from] = { background: theme.highlight };
      styles[lastMove.to] = { background: theme.highlight };
    }
    if (chess?.inCheck()) {
      const kingSquare = chess
        .board()
        .flat()
        .find((p) => p && p.type === 'k' && p.color === chess.turn())?.square;
      if (kingSquare) styles[kingSquare] = { background: 'radial-gradient(circle, rgba(224,86,91,0.9) 0%, rgba(224,86,91,0) 75%)' };
    }
    if (selected) styles[selected] = { ...styles[selected], background: theme.highlight };
    for (const t of legalMoves ? targets : []) {
      const occupied = !!chess?.get(t);
      styles[t] = {
        ...styles[t],
        background: occupied
          ? 'radial-gradient(circle, transparent 58%, rgba(0,0,0,0.18) 60%)'
          : 'radial-gradient(circle, rgba(0,0,0,0.18) 22%, transparent 24%)',
      };
    }
    if (premove) {
      styles[premove.from] = { background: 'rgba(95, 140, 200, 0.55)' };
      styles[premove.to] = { background: 'rgba(95, 140, 200, 0.7)' };
    }
    return styles;
  }, [lastMove, chess, selected, targets, premove, theme, legalMoves]);

  // Position of the badge's square, as a percentage of the board, from the viewer's side.
  const badgePos = (() => {
    if (!badge) return null;
    const file = badge.square.charCodeAt(0) - 97;
    const rank = Number(badge.square[1]) - 1;
    const col = orientation === 'white' ? file : 7 - file;
    const row = orientation === 'white' ? 7 - rank : rank;
    return { left: `${((col + 1) / 8) * 100}%`, top: `${(row / 8) * 100}%` };
  })();

  return (
    <div className="relative">
    <Chessboard
      id={id}
      position={fen}
      boardOrientation={orientation}
      onPieceDrop={handleDrop}
      onSquareClick={handleSquareClick}
      onPromotionPieceSelect={handlePromotionSelect}
      showPromotionDialog={promotion !== null}
      promotionToSquare={promotion?.to ?? null}
      isDraggablePiece={({ piece }: { piece: PieceCode }) => mayMoveColor(piece[0] as 'w' | 'b', true)}
      customSquareStyles={squareStyles}
      customArrows={arrows}
      customLightSquareStyle={{ backgroundColor: theme.light }}
      customDarkSquareStyle={{ backgroundColor: theme.dark }}
      customBoardStyle={{ borderRadius: '4px', boxShadow: '0 6px 24px rgba(0,0,0,0.35)' }}
      showBoardNotation={coordinates}
      autoPromoteToQueen={autoQueen}
      animationDuration={ANIMATION_MS[animation]}
      arePremovesAllowed={false}
    />
      {badge && badgePos ? (
        <div
          className="pointer-events-none absolute z-10 -translate-x-[70%] -translate-y-[30%] drop-shadow"
          style={badgePos}
        >
          {badge.node}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Picks the sound for a position change. If `lastMove` leads from the old
 * position to the new one, the move itself decides (capture, castle, check…).
 * Otherwise (jumping around in analysis, a resync) the new position decides:
 * check or a plain move.
 */
export function soundFor(before: string, after: string, lastMove?: { from: string; to: string } | null) {
  if (lastMove) {
    try {
      const probe = new Chess(before);
      probe.move({ from: lastMove.from, to: lastMove.to, promotion: 'q' });
      if (probe.fen().split(' ')[0] === after.split(' ')[0] || isUnderpromotion(before, lastMove)) {
        return classifyMove(before, `${lastMove.from}${lastMove.to}`);
      }
    } catch {
      /* not the move that led here */
    }
  }
  try {
    return new Chess(after).inCheck() ? 'check' : 'move';
  } catch {
    return 'move';
  }
}

/** A pawn promoted to something other than a queen: the board check above can't match it, but it is still this move. */
function isUnderpromotion(before: string, lastMove: { from: string; to: string }) {
  try {
    const piece = new Chess(before).get(lastMove.from as Square);
    return piece?.type === 'p' && (lastMove.to[1] === '8' || lastMove.to[1] === '1');
  } catch {
    return false;
  }
}
