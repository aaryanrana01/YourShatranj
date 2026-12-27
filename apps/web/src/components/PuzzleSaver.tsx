import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { puzzlesFromReview, sourceLabel } from '../engine/puzzles';
import type { ReviewSummary } from '../engine/review';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { setReturnTo } from '../lib/returnTo';
import { PuzzleIcon } from './Icons';

/**
 * Shown after a review: turns the user's own mistakes and blunders from this
 * game into practice puzzles. The user's side is guessed from the player
 * names; they can switch it (handy for chess.com games under another name).
 */
export function PuzzleSaver({
  review,
  fensBefore,
  names,
  pgnDate,
  gameId,
}: {
  review: ReviewSummary;
  fensBefore: string[];
  names: { w: string; b: string };
  pgnDate?: string;
  gameId: string | null;
}) {
  const { user, status } = useAuth();
  const guess = useMemo<'w' | 'b' | null>(() => {
    const me = user?.username.toLowerCase();
    if (!me) return null;
    if (names.w.toLowerCase() === me) return 'w';
    if (names.b.toLowerCase() === me) return 'b';
    return null;
  }, [user, names.w, names.b]);
  const [color, setColor] = useState<'w' | 'b' | null>(guess);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ saved: number; skipped: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const side = color ?? guess;

  const candidates = useMemo(() => {
    if (!side) return [];
    const opponent = side === 'w' ? names.b : names.w;
    return puzzlesFromReview(review, fensBefore, side, { label: sourceLabel(opponent, pgnDate), gameId });
  }, [review, fensBefore, side, names, pgnDate, gameId]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      let saved = 0;
      let skipped = 0;
      // The server takes up to 20 at a time.
      for (let i = 0; i < candidates.length; i += 20) {
        const res = await api<{ saved: number; skipped: number }>('/api/puzzles', {
          method: 'POST',
          body: JSON.stringify({ puzzles: candidates.slice(i, i + 20) }),
        });
        saved += res.saved;
        skipped += res.skipped;
      }
      setResult({ saved, skipped });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the puzzles');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel p-4">
      <h2 className="mb-2 flex items-center gap-2 font-extrabold">
        <PuzzleIcon className="h-5 w-5 text-go-hi" /> Practise your mistakes
      </h2>
      {status !== 'authed' ? (
        <p className="text-sm text-muted">
          <Link to="/login" className="font-bold text-go-hi hover:underline" onClick={() => setReturnTo('/puzzles')}>
            Log in
          </Link>{' '}
          to turn the mistakes in your games into puzzles you can practise.
        </p>
      ) : (
        <div className="space-y-3">
          <div>
            <p className="mb-1.5 text-sm text-muted">Your side in this game</p>
            <div className="grid grid-cols-2 gap-2">
              {(['w', 'b'] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={side === c}
                  onClick={() => {
                    setColor(c);
                    setResult(null);
                  }}
                  className={`truncate rounded-md px-2 py-1.5 text-sm font-bold ${side === c ? 'bg-go text-white' : 'bg-raised text-ink hover:bg-line'}`}
                >
                  {names[c]}
                </button>
              ))}
            </div>
          </div>
          {!side ? null : result ? (
            <div className="pop-in rounded-lg bg-go/15 p-3 text-sm ring-1 ring-go/50">
              <p className="font-bold">
                {result.saved === 0 ? 'Already saved' : `Saved ${result.saved} puzzle${result.saved === 1 ? '' : 's'}`}
                {result.skipped > 0 && result.saved > 0 ? ` (${result.skipped} already saved)` : ''}
              </p>
              <Link to="/puzzles" className="mt-1 inline-block font-bold text-go-hi hover:underline">
                Practise now
              </Link>
            </div>
          ) : candidates.length === 0 ? (
            <p className="text-sm text-muted">No mistakes or blunders by {names[side]} in this game. Nothing to practise!</p>
          ) : (
            <button type="button" className="btn-go w-full" onClick={save} disabled={busy}>
              {busy ? 'Saving…' : `Save ${candidates.length} as puzzle${candidates.length === 1 ? '' : 's'}`}
            </button>
          )}
          {error ? <p className="text-sm text-blunder">{error}</p> : null}
        </div>
      )}
    </section>
  );
}
