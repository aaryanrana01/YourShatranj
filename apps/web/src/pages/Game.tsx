import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Color } from '@chess/shared';
import { Board } from '../components/Board';
import { Clock } from '../components/Clock';
import { MoveList } from '../components/MoveList';
import { PlayerBar } from '../components/PlayerBar';
import { useAuth } from '../lib/auth';
import { describeResult, signed } from '../lib/format';
import { useSettings } from '../lib/settings';
import { playSound } from '../lib/sound';
import { getSocket } from '../lib/socket';
import { useLiveGame } from '../lib/useLiveGame';

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function Game() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const { state, syncedAt, error, connected, move, act, respondDraw } = useLiveGame(id);
  const now = useNow(state?.status === 'active');
  const lowTimeWarning = useSettings((st) => st.lowTimeWarning);
  const navigate = useNavigate();

  // A rematch (or any new game for this player) starts: go straight to it.
  useEffect(() => {
    const socket = getSocket();
    const onMatch = ({ gameId }: { gameId: string }) => {
      if (gameId !== id) navigate(`/game/${gameId}`);
    };
    socket.on('match:found', onMatch);
    return () => {
      socket.off('match:found', onMatch);
    };
  }, [id, navigate]);
  const [confirmResign, setConfirmResign] = useState(false);

  // Sounds for the start and end of the game, and a one-time warning when your clock runs low.
  const seenStatus = useRef<{ id: string; status: string } | null>(null);
  const warnedLow = useRef<string | null>(null);
  useEffect(() => {
    if (!state) return;
    const prev = seenStatus.current;
    seenStatus.current = { id: state.id, status: state.status };
    if (!prev || prev.id !== state.id) {
      if (state.status === 'active' && state.ply === 0) playSound('start');
      return;
    }
    if (prev.status === 'active' && state.status !== 'active') {
      playSound('end');
      setConfirmResign(false);
    }
  }, [state]);
  const myColorEarly: Color | null = state ? (state.white.id === user?.id ? 'w' : state.black.id === user?.id ? 'b' : null) : null;
  useEffect(() => {
    if (!state || !myColorEarly || !lowTimeWarning || warnedLow.current === state.id) return;
    if (state.status !== 'active' || !state.clockRunning || state.turn !== myColorEarly) return;
    const left = state.clocks[myColorEarly] - (performance.now() - syncedAt);
    // Once per game: the first time your own running clock is under 10 seconds.
    if (left < 10_000) {
      warnedLow.current = state.id;
      playSound('lowTime');
    }
  }, [now, state, myColorEarly, lowTimeWarning, syncedAt]);

  // After a rematch the page switches games: show loading until the new game's state arrives.
  if (!state || state.id !== id) {
    return <p className="text-muted">{error ?? 'Loading game…'}</p>;
  }

  const myColor: Color | null = state.white.id === user?.id ? 'w' : state.black.id === user?.id ? 'b' : null;
  const orientation = myColor === 'b' ? 'black' : 'white';
  const bottom: Color = orientation === 'white' ? 'w' : 'b';
  const top: Color = bottom === 'w' ? 'b' : 'w';
  const active = state.status === 'active';
  const last = state.moves[state.moves.length - 1];
  const opponent: Color | null = myColor ? (myColor === 'w' ? 'b' : 'w') : null;
  // Server time and our clock differ; translate server timestamps by the offset seen at sync.
  const serverOffset = state.serverNow - (Date.now() - (performance.now() - syncedAt));
  const claimAt = opponent ? state.claimWinAt[opponent] : null;
  const canClaim = claimAt !== null && now + serverOffset >= claimAt;
  const canAbort = myColor !== null && active && (myColor === 'w' ? state.ply === 0 : state.ply < 2);

  const bar = (c: Color) => {
    const p = c === 'w' ? state.white : state.black;
    const delta = state.ratingChanges?.[c];
    return (
      <PlayerBar
        name={p.username}
        rating={p.rating}
        color={c}
        fen={state.fen}
        linkToProfile
        note={
          state.disconnectedAt[c] !== null && active ? (
            <span className="font-bold text-blunder">Disconnected</span>
          ) : delta !== undefined && delta !== null ? (
            <span className={`font-bold ${delta >= 0 ? 'text-go-hi' : 'text-blunder'}`}>{signed(delta)} rating</span>
          ) : null
        }
        right={
          <Clock ms={state.clocks[c]} running={active && state.clockRunning && state.turn === c} syncedAt={syncedAt} label={p.username} />
        }
      />
    );
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section aria-label="Board">
        <div className="mx-auto w-full max-w-[min(100%,calc(100vh-150px))]">
          {bar(top)}
          <Board
            id={`game-${state.id}`}
            fen={state.fen}
            orientation={orientation}
            movable={active ? myColor : null}
            onMove={move}
            lastMove={last ? { from: last.uci.slice(0, 2), to: last.uci.slice(2, 4) } : null}
            premoves
          />
          {bar(bottom)}
        </div>
      </section>

      <aside className="panel flex flex-col gap-3 p-4 lg:self-start">
        {!connected ? (
          <p className="rounded-lg bg-mistake/20 px-3 py-2 text-sm font-semibold text-mistake">Reconnecting. Your clock keeps running.</p>
        ) : null}

        {active && state.abortAt ? (
          <p className="rounded-lg bg-raised px-3 py-2 text-sm text-muted">
            {state.turn === myColor ? 'Make your first move.' : 'Waiting for the first move.'} The game is cancelled in{' '}
            <span className="tabular font-bold text-ink">{Math.max(0, Math.ceil((state.abortAt - (now + serverOffset)) / 1000))} s</span>.
          </p>
        ) : null}

        {!active ? (
          <div className="pop-in rounded-xl bg-raised p-4 text-center">
            {myColor && state.endReason !== 'aborted' ? (
              <p
                className={`text-2xl font-black ${
                  state.result === '1/2-1/2'
                    ? 'text-muted'
                    : (state.result === '1-0') === (myColor === 'w')
                      ? 'text-go-hi'
                      : 'text-blunder'
                }`}
              >
                {state.result === '1/2-1/2' ? 'Draw' : (state.result === '1-0') === (myColor === 'w') ? 'You won!' : 'You lost'}
              </p>
            ) : null}
            <p className={myColor && state.endReason !== 'aborted' ? 'mt-0.5 font-semibold text-ink' : 'text-xl font-extrabold'}>
              {describeResult(state.result, state.endReason, state.white.username, state.black.username)}
            </p>
            {state.result !== '*' ? <p className="tabular mt-0.5 text-muted">{state.result}</p> : null}
            {state.rated && state.endReason !== 'aborted' && !state.ratingChanges ? (
              <p className="mt-1 text-xs text-muted">Updating ratings…</p>
            ) : null}
            <div className="mt-4 flex flex-col gap-2">
              {state.endReason !== 'aborted' ? (
                <Link to={`/analysis?game=${state.id}`} className="btn-go py-3 text-lg">
                  Game review
                </Link>
              ) : null}
              {myColor ? (
                state.rematchGameId ? (
                  <Link to={`/game/${state.rematchGameId}`} className="btn-quiet">
                    Go to the rematch
                  </Link>
                ) : state.rematchOffer === opponent ? (
                  <div className="pop-in rounded-lg bg-go/15 p-2.5 ring-1 ring-go/50">
                    <p className="mb-2 text-sm font-bold">
                      {(opponent === 'w' ? state.white : state.black).username} wants a rematch
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" className="btn-go" onClick={() => act('game:rematch:offer')}>
                        Accept
                      </button>
                      <button type="button" className="btn-quiet" onClick={() => act('game:rematch:decline')}>
                        Decline
                      </button>
                    </div>
                  </div>
                ) : state.rematchOffer === myColor ? (
                  <div className="flex items-center gap-2">
                    <span className="btn-quiet flex-1 cursor-default opacity-80">
                      Rematch offered
                      <span className="searching-dots" aria-hidden>
                        <span>.</span>
                        <span>.</span>
                        <span>.</span>
                      </span>
                    </span>
                    <button type="button" className="btn-quiet px-3" onClick={() => act('game:rematch:decline')}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button type="button" className="btn-quiet" onClick={() => act('game:rematch:offer')}>
                    Rematch
                  </button>
                )
              ) : null}
              <Link to="/" className="btn-quiet">
                New game
              </Link>
            </div>
          </div>
        ) : null}

        {active && myColor && state.drawOffer === opponent ? (
          <div className="rounded-xl bg-raised p-3">
            <p className="mb-2 font-semibold">Your opponent offers a draw.</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn-go" onClick={() => respondDraw(true)}>
                Accept
              </button>
              <button type="button" className="btn-quiet" onClick={() => respondDraw(false)}>
                Decline
              </button>
            </div>
          </div>
        ) : null}

        {active && myColor && canClaim ? (
          <div className="rounded-xl bg-raised p-3">
            <p className="mb-2 font-semibold">Your opponent left the game.</p>
            <button type="button" className="btn-go w-full" onClick={() => act('game:claim-win')}>
              Claim the win
            </button>
          </div>
        ) : null}

        <div className="rounded-lg bg-felt/60 py-1">
          <MoveList moves={state.moves} current={state.moves.length} maxHeight="max-h-[46vh]" />
        </div>

        {active && myColor ? (
          canAbort ? (
            <button type="button" className="btn-quiet" onClick={() => act('game:abort')}>
              Cancel game
            </button>
          ) : confirmResign ? (
            <div className="pop-in rounded-xl bg-raised p-3">
              <p className="mb-2 font-semibold">Resign this game?</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className="btn bg-blunder text-white hover:brightness-110"
                  onClick={() => {
                    setConfirmResign(false);
                    void act('game:resign');
                  }}
                >
                  Yes, resign
                </button>
                <button type="button" className="btn-quiet" onClick={() => setConfirmResign(false)}>
                  Keep playing
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className="btn-quiet"
                disabled={state.drawOffer === myColor || state.ply < 2}
                onClick={() => act('game:draw:offer')}
              >
                {state.drawOffer === myColor ? 'Draw offered' : 'Offer draw'}
              </button>
              <button type="button" className="btn-quiet" onClick={() => setConfirmResign(true)}>
                Resign
              </button>
            </div>
          )
        ) : null}

        {!myColor && active ? <p className="text-sm text-muted">You're watching this game.</p> : null}
        {error ? <p className="text-sm text-blunder">{error}</p> : null}
      </aside>
    </div>
  );
}
