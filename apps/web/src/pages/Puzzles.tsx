import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Chess, type Square } from 'chess.js';
import type { PuzzleInfo, PuzzleSummary } from '@chess/shared';
import { Board } from '../components/Board';
import { PuzzleIcon } from '../components/Icons';
import { MoveBadge } from '../components/MoveBadge';
import { judgeAnswer } from '../engine/puzzles';
import { Engine } from '../engine/stockfish';
import { terminalEvalCp } from '../engine/terminal';
import { scoreToCp } from '../engine/uci';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { setReturnTo } from '../lib/returnTo';
import { playSound } from '../lib/sound';

type Phase = 'loading' | 'empty' | 'caughtUp' | 'solving' | 'checking' | 'solved' | 'wrong' | 'revealed';

/** Depth for judging an answer that isn't the engine's own move: quick, and plenty to tell good from bad. */
const CHECK_DEPTH = 14;

function san(fen: string, uci: string): string {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return uci;
  }
}

function inWords(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms < 60 * 60 * 1000) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < 24 * 60 * 60 * 1000) return `in ${Math.round(ms / 3_600_000)} h`;
  const days = Math.round(ms / 86_400_000);
  return `in ${days} day${days === 1 ? '' : 's'}`;
}

/**
 * Practice puzzles made from your own mistakes. The answer is the engine's
 * best move, but any move that keeps nearly the same winning chances also
 * counts: Stockfish checks it right here in the browser.
 */
export function Puzzles() {
  const { status } = useAuth();
  const navigate = useNavigate();
  const engineRef = useRef<Engine | null>(null);
  const [summary, setSummary] = useState<PuzzleSummary | null>(null);
  const [puzzle, setPuzzle] = useState<PuzzleInfo | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [fen, setFen] = useState<string>('');
  const [last, setLast] = useState<{ from: string; to: string } | null>(null);
  const [recorded, setRecorded] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    engineRef.current = new Engine();
    return () => engineRef.current?.dispose();
  }, []);

  useEffect(() => {
    if (status === 'guest') {
      setReturnTo('/puzzles');
      navigate('/login', { replace: true });
    }
  }, [status, navigate]);

  const refreshSummary = useCallback(async () => {
    const s = await api<PuzzleSummary>('/api/puzzles/summary');
    setSummary(s);
    return s;
  }, []);

  const loadNext = useCallback(
    async (any = false) => {
      setError(null);
      setNote(null);
      setPhase('loading');
      try {
        const [s, { puzzle: p }] = await Promise.all([
          refreshSummary(),
          api<{ puzzle: PuzzleInfo | null }>(`/api/puzzles/next${any ? '?any=1' : ''}`),
        ]);
        if (!p) {
          setPuzzle(null);
          setPhase(s.total === 0 ? 'empty' : 'caughtUp');
          return;
        }
        setPuzzle(p);
        setFen(p.fen);
        setLast(null);
        setRecorded(false);
        setPhase('solving');
      } catch {
        setError('Could not load your puzzles. Check your connection and try again.');
      }
    },
    [refreshSummary],
  );

  useEffect(() => {
    if (status === 'authed') void loadNext();
  }, [status, loadNext]);

  /** Saves the first try only: later tries are practice and don't change the schedule. */
  async function finish(solved: boolean) {
    setPhase(solved ? 'solved' : 'wrong');
    playSound(solved ? 'success' : 'fail');
    if (!puzzle || recorded) return;
    setRecorded(true);
    try {
      const updated = await api<PuzzleInfo>(`/api/puzzles/${puzzle.id}/result`, {
        method: 'POST',
        body: JSON.stringify({ solved }),
      });
      setPuzzle(updated);
      void refreshSummary();
    } catch {
      setError('Your result could not be saved.');
    }
  }

  function onMove(uci: string): boolean {
    if (phase !== 'solving' || !puzzle) return false;
    const chess = new Chess(puzzle.fen);
    try {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      return false;
    }
    const after = chess.fen();
    setFen(after);
    setLast({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
    if (uci === puzzle.solution) {
      setNote(null);
      void finish(true);
      return true;
    }
    if (chess.isCheckmate()) {
      setNote('Checkmate works too!');
      void finish(true);
      return true;
    }
    // A different move: ask the engine whether it's just as good.
    setPhase('checking');
    const mover = puzzle.fen.split(' ')[1] === 'b' ? 'b' : 'w';
    const engine = engineRef.current;
    void (async () => {
      let whiteCp = terminalEvalCp(after);
      if (whiteCp === null && engine) {
        const res = await engine.search(after, { depth: CHECK_DEPTH, movetime: 3000 });
        whiteCp = res.score ? scoreToCp(res.score) : null;
      }
      if (whiteCp === null) {
        // No verdict (engine stopped): treat it as "not the answer" without counting it against you.
        setNote('Couldn’t check that move. Try again.');
        setFen(puzzle.fen);
        setLast(null);
        setPhase('solving');
        return;
      }
      const verdict = judgeAnswer(puzzle.solutionCp, mover === 'w' ? whiteCp : -whiteCp);
      setNote(verdict.accepted ? 'Not the engine’s first choice, but just as good.' : null);
      void finish(verdict.accepted);
    })();
    return true;
  }

  function retry() {
    if (!puzzle) return;
    setFen(puzzle.fen);
    setLast(null);
    setNote(null);
    setPhase('solving');
  }

  function reveal() {
    if (!puzzle) return;
    if (!recorded) void finish(false);
    setFen(puzzle.fen);
    setLast(null);
    setPhase('revealed');
  }

  async function remove() {
    if (!puzzle) return;
    await api(`/api/puzzles/${puzzle.id}`, { method: 'DELETE' }).catch(() => {});
    void loadNext();
  }

  const turn = puzzle?.fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const solutionSan = puzzle ? san(puzzle.fen, puzzle.solution) : '';
  const playedSan = puzzle ? san(puzzle.fen, puzzle.played) : '';
  // After "Show answer", a green arrow draws the engine's move.
  const arrows: [Square, Square, string][] =
    puzzle && phase === 'revealed'
      ? [[puzzle.solution.slice(0, 2) as Square, puzzle.solution.slice(2, 4) as Square, 'rgba(111,163,63,0.95)']]
      : [];

  const stats = summary ? (
    <div className="grid grid-cols-3 gap-2 text-center">
      {[
        { label: 'Due now', value: summary.due },
        { label: 'Mastered', value: summary.mastered },
        { label: 'All puzzles', value: summary.total },
      ].map((s) => (
        <div key={s.label} className="rounded-lg bg-raised px-2 py-2.5">
          <p className="tabular text-2xl font-extrabold">{s.value}</p>
          <p className="text-xs text-muted">{s.label}</p>
        </div>
      ))}
    </div>
  ) : null;

  if (phase === 'empty' || phase === 'caughtUp' || (phase === 'loading' && !puzzle)) {
    return (
      <div className="mx-auto max-w-xl">
        <div className="mb-5 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-go text-white">
            <PuzzleIcon className="h-6 w-6" />
          </span>
          <h1 className="text-2xl font-extrabold">Your puzzles</h1>
        </div>
        {phase === 'loading' ? (
          <p className="text-muted">{error ?? 'Loading…'}</p>
        ) : (
          <section className="panel pop-in space-y-4 p-6 text-center">
            {phase === 'empty' ? (
              <>
                <p className="text-xl font-extrabold">Turn your mistakes into practice</p>
                <p className="text-muted">
                  Review one of your games, then press <span className="font-bold text-ink">Save as puzzles</span>. Every mistake and
                  blunder you made becomes a position to solve, and each one comes back until you’ve got it.
                </p>
                <Link to="/" className="btn-go">
                  Pick a game to review
                </Link>
              </>
            ) : (
              <>
                <p className="text-xl font-extrabold">You’re all caught up</p>
                <p className="text-muted">
                  {summary?.nextDueAt ? `Your next puzzle is due ${inWords(summary.nextDueAt)}.` : 'Nothing is due right now.'} Puzzles you
                  solve come back less often; ones you miss come back soon.
                </p>
                {stats}
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" className="btn-go" onClick={() => void loadNext(true)}>
                    Practise anyway
                  </button>
                  <Link to="/" className="btn-quiet">
                    Review another game
                  </Link>
                </div>
              </>
            )}
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section aria-label="Puzzle board">
        <div className="mx-auto w-full max-w-[min(100%,calc(100vh-150px))]">
          {puzzle ? (
            <Board
              id="puzzle"
              fen={fen}
              orientation={turn === 'w' ? 'white' : 'black'}
              movable={phase === 'solving' ? turn : null}
              onMove={onMove}
              lastMove={last}
              arrows={arrows}
            />
          ) : null}
        </div>
      </section>

      <aside className="panel flex flex-col gap-4 p-4 lg:self-start">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-go text-white">
            <PuzzleIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold leading-tight">Find the better move</h1>
            <p className="truncate text-sm text-muted">{puzzle?.sourceLabel}</p>
          </div>
        </div>

        <div
          className={`rounded-xl p-3.5 ${
            phase === 'solved' ? 'pop-in bg-go/20 ring-1 ring-go/60' : phase === 'wrong' ? 'pop-in bg-blunder/15 ring-1 ring-blunder/50' : 'bg-raised'
          }`}
          aria-live="polite"
        >
          {phase === 'solving' || phase === 'loading' ? (
            <>
              <p className="flex items-center gap-2 font-bold">
                <span className={`h-3.5 w-3.5 rounded-sm ring-1 ring-line ${turn === 'w' ? 'bg-ink' : 'bg-[#1d1c1a]'}`} aria-hidden />
                {turn === 'w' ? 'White' : 'Black'} to move
              </p>
              <p className="mt-1 text-sm text-muted">
                In your game you made a {puzzle?.classification} here. What should you have played?
              </p>
              {note ? <p className="mt-2 text-sm text-mistake">{note}</p> : null}
            </>
          ) : phase === 'checking' ? (
            <p className="font-bold">
              Checking your move
              <span className="searching-dots" aria-hidden>
                <span>.</span>
                <span>.</span>
                <span>.</span>
              </span>
            </p>
          ) : phase === 'solved' ? (
            <>
              <p className="text-xl font-black text-go-hi">Solved!</p>
              {note ? <p className="text-sm">{note}</p> : null}
              <p className="mt-1 text-sm text-muted">
                The engine’s move is <span className="font-bold text-ink">{solutionSan}</span>. In the game you played{' '}
                <span className="font-bold text-ink">{playedSan}</span>.
              </p>
            </>
          ) : phase === 'wrong' ? (
            <>
              <p className="text-xl font-black text-blunder">Not quite</p>
              <p className="mt-1 text-sm text-muted">That move gives away too much. Try again, or see the answer.</p>
            </>
          ) : (
            <>
              <p className="font-bold">
                The answer: <span className="text-go-hi">{solutionSan}</span>
              </p>
              <p className="mt-1 text-sm text-muted">
                In the game you played <span className="font-bold text-ink">{playedSan}</span>. This puzzle comes back soon.
              </p>
            </>
          )}
        </div>

        <div className="flex flex-col gap-2">
          {phase === 'solved' || phase === 'revealed' ? (
            <button type="button" className="btn-go py-3 text-lg" onClick={() => void loadNext()}>
              Next puzzle
            </button>
          ) : phase === 'wrong' ? (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn-go" onClick={retry}>
                Try again
              </button>
              <button type="button" className="btn-quiet" onClick={reveal}>
                Show answer
              </button>
            </div>
          ) : (
            <button type="button" className="btn-quiet" onClick={reveal} disabled={phase !== 'solving'}>
              Show answer
            </button>
          )}
        </div>

        {puzzle ? (
          <div className="flex items-center justify-between gap-2 text-sm text-muted">
            <span className="flex items-center gap-2">
              <MoveBadge kind={puzzle.classification} size="sm" />
              {puzzle.streak > 0 ? `Solved ${puzzle.streak}× in a row` : puzzle.attempts > 0 ? 'Missed last time' : 'New puzzle'}
            </span>
            {puzzle.sourceGameId ? (
              <Link to={`/analysis?game=${puzzle.sourceGameId}`} className="font-semibold text-go-hi hover:underline">
                See the game
              </Link>
            ) : null}
          </div>
        ) : null}

        {stats}

        {error ? <p className="text-sm text-blunder">{error}</p> : null}
        <button type="button" className="self-start text-xs text-faint hover:text-muted hover:underline" onClick={() => void remove()}>
          Remove this puzzle
        </button>
      </aside>
    </div>
  );
}
