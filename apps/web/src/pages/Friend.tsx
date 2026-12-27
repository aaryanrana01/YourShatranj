import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { type ChallengeInfo, type TimeControlKey, parseTimeControl } from '@chess/shared';
import { FriendIcon, LinkIcon } from '../components/Icons';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { TIME_GROUPS, tcName } from '../lib/format';
import { setReturnTo } from '../lib/returnTo';
import { getSocket } from '../lib/socket';

type ColorChoice = 'w' | 'random' | 'b';
const COLORS: { id: ColorChoice; label: string }[] = [
  { id: 'w', label: 'White' },
  { id: 'random', label: 'Random' },
  { id: 'b', label: 'Black' },
];

function colorLabel(c: ColorChoice, forCreator: boolean): string {
  if (c === 'random') return 'Colours are picked at random';
  const creatorWhite = c === 'w';
  return forCreator ? `You play ${creatorWhite ? 'White' : 'Black'}` : `You play ${creatorWhite ? 'Black' : 'White'}`;
}

/** /friend: pick the settings and create a link to send to a friend. */
export function FriendSetup() {
  const navigate = useNavigate();
  const { status } = useAuth();
  const [tc, setTc] = useState<TimeControlKey>('600+0');
  const [color, setColor] = useState<ColorChoice>('random');
  const [rated, setRated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status === 'guest') {
      setReturnTo('/friend');
      navigate('/login', { replace: true });
    }
  }, [status, navigate]);

  async function create() {
    setBusy(true);
    setError(null);
    const socket = getSocket();
    if (!socket.connected) socket.connect();
    const res = await socket.emitWithAck('challenge:create', { timeControl: tc, color, rated });
    setBusy(false);
    if (res.ok) navigate(`/challenge/${res.data.id}`);
    else setError(res.message);
  }

  return (
    <div className="mx-auto max-w-lg">
      <div className="mb-5 flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-go text-white">
          <FriendIcon className="h-6 w-6" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold">Play a friend</h1>
          <p className="text-sm text-muted">Make a link, send it to them, and the game starts when they open it.</p>
        </div>
      </div>

      <section className="panel space-y-5 p-5">
        <div>
          <p className="mb-2 font-bold">Time</p>
          <div className="space-y-3">
            {TIME_GROUPS.map((g) => (
              <div key={g.label}>
                <p className="mb-1.5 text-sm font-semibold text-muted">{g.label}</p>
                <div className="grid grid-cols-3 gap-2">
                  {g.keys.map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setTc(k)}
                      aria-pressed={k === tc}
                      className={`rounded-md py-2 text-sm font-bold ${k === tc ? 'bg-go text-white' : 'bg-raised text-ink hover:bg-line'}`}
                    >
                      {tcName(k)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 font-bold">You play</p>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Your colour">
            {COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={color === c.id}
                onClick={() => setColor(c.id)}
                className={`flex items-center justify-center gap-2 rounded-md py-2.5 text-sm font-bold ${
                  color === c.id ? 'bg-go text-white' : 'bg-raised text-ink hover:bg-line'
                }`}
              >
                <span
                  aria-hidden
                  className={`h-3.5 w-3.5 rounded-sm ring-1 ring-line ${
                    c.id === 'w' ? 'bg-ink' : c.id === 'b' ? 'bg-[#1d1c1a]' : 'bg-gradient-to-r from-ink from-50% to-[#1d1c1a] to-50%'
                  }`}
                />
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 font-bold">Game type</p>
          <div className="grid grid-cols-2 gap-2">
            {[false, true].map((r) => (
              <button
                key={String(r)}
                type="button"
                aria-pressed={rated === r}
                onClick={() => setRated(r)}
                className={`rounded-md px-3 py-2.5 text-left ${rated === r ? 'bg-go text-white' : 'bg-raised text-ink hover:bg-line'}`}
              >
                <span className="block text-sm font-bold">{r ? 'Rated' : 'Casual'}</span>
                <span className={`block text-xs ${rated === r ? 'text-white/80' : 'text-muted'}`}>
                  {r ? 'Ratings change, like any game' : 'Just for fun, ratings stay the same'}
                </span>
              </button>
            ))}
          </div>
        </div>

        {error ? <p className="text-sm text-blunder">{error}</p> : null}
        <button type="button" className="btn-go w-full py-3.5 text-lg" onClick={create} disabled={busy || status !== 'authed'}>
          <LinkIcon className="h-5 w-5" /> {busy ? 'Creating…' : 'Create link'}
        </button>
      </section>
    </div>
  );
}

function useCountdown(until: number | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (until === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return until === null ? 0 : Math.max(0, until - now);
}

/** /challenge/:id: the creator waits here; anyone else sees the invitation and can accept. */
export function ChallengePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { user, status } = useAuth();
  const [info, setInfo] = useState<ChallengeInfo | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const left = useCountdown(info?.expiresAt ?? null);
  const isMine = !!info && !!user && info.creator.id === user.id;
  const link = `${window.location.origin}/challenge/${id}`;

  useEffect(() => {
    let cancelled = false;
    api<ChallengeInfo>(`/api/challenges/${encodeURIComponent(id)}`)
      .then((c) => !cancelled && setInfo(c))
      .catch((err) => !cancelled && setGone(err instanceof ApiError ? err.message : 'This link has expired or was already used'));
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Both players are sent to the game the moment it starts; the creator also hears if the link was closed.
  useEffect(() => {
    if (status !== 'authed') return;
    const socket = getSocket();
    if (!socket.connected) socket.connect();
    const onMatch = ({ gameId }: { gameId: string }) => navigate(`/game/${gameId}`);
    const onClosed = ({ challengeId }: { challengeId: string }) => {
      if (challengeId === id) setGone('This link was cancelled.');
    };
    socket.on('match:found', onMatch);
    socket.on('challenge:closed', onClosed);
    return () => {
      socket.off('match:found', onMatch);
      socket.off('challenge:closed', onClosed);
    };
  }, [status, id, navigate]);

  useEffect(() => {
    if (info && left === 0) setGone('This link has expired.');
  }, [info, left]);

  async function accept() {
    if (status !== 'authed') {
      setReturnTo(`/challenge/${id}`);
      navigate('/register');
      return;
    }
    setBusy(true);
    setError(null);
    const res = await getSocket().emitWithAck('challenge:accept', { challengeId: id });
    setBusy(false);
    if (res.ok) navigate(`/game/${res.data.gameId}`);
    else setError(res.message);
  }

  async function cancel() {
    await getSocket().emitWithAck('challenge:cancel', { challengeId: id });
    navigate('/');
  }

  async function share() {
    const text = `Play me at chess on YourShatranj (${info ? tcName(info.timeControl) : ''})`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'YourShatranj challenge', text, url: link });
        return;
      } catch {
        /* closed the share sheet: fall back to copying */
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Copy the link from the box above.');
    }
  }

  if (gone) {
    return (
      <div className="mx-auto max-w-md pt-10 text-center">
        <p className="text-2xl font-extrabold">{gone}</p>
        <p className="mt-2 text-muted">Ask your friend for a new link, or make one yourself.</p>
        <div className="mt-6 flex justify-center gap-3">
          <Link to="/friend" className="btn-go">
            New link
          </Link>
          <Link to="/" className="btn-quiet">
            Lobby
          </Link>
        </div>
      </div>
    );
  }
  if (!info || status === 'loading') return <p className="text-muted">Loading…</p>;

  const minutes = Math.floor(left / 60_000);
  const seconds = String(Math.floor((left % 60_000) / 1000)).padStart(2, '0');
  const settings = `${tcName(info.timeControl)} · ${parseTimeControl(info.timeControl).timeClass} · ${info.rated ? 'rated' : 'casual'}`;

  if (isMine) {
    return (
      <div className="mx-auto max-w-lg">
        <section className="panel pop-in p-5 text-center sm:p-6">
          <span className="searching-ring mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-raised text-go-hi">
            <FriendIcon className="h-8 w-8" />
          </span>
          <h1 className="text-2xl font-extrabold">Waiting for your friend</h1>
          <p className="mt-1 text-muted">
            {settings}. {colorLabel(info.color, true)}.
          </p>
          <div className="mt-5 flex items-center gap-2 rounded-lg bg-felt p-2 pl-3 text-left">
            <input className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Challenge link" />
            <button type="button" className="btn-go shrink-0 px-4 py-2 text-sm" onClick={share}>
              {copied ? 'Copied!' : 'Share link'}
            </button>
          </div>
          <p className="mt-3 text-xs text-muted">
            The game starts as soon as they accept. The link works once and expires in{' '}
            <span className="tabular font-bold text-ink">
              {minutes}:{seconds}
            </span>
            .
          </p>
          {error ? <p className="mt-2 text-sm text-blunder">{error}</p> : null}
          <button type="button" className="btn-quiet mt-5 w-full" onClick={cancel}>
            Cancel link
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md">
      <section className="panel pop-in p-6 text-center">
        <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-xl bg-go text-3xl font-black text-white">
          {info.creator.username.slice(0, 1).toUpperCase()}
        </span>
        <h1 className="text-2xl font-extrabold">
          {info.creator.username} <span className="tabular text-lg font-semibold text-muted">({info.creator.rating})</span>
        </h1>
        <p className="mt-1 text-lg">invites you to a game</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2 text-sm">
          <span className="rounded-md bg-raised px-3 py-1 font-bold">{tcName(info.timeControl)}</span>
          <span className="rounded-md bg-raised px-3 py-1 font-bold capitalize">{info.rated ? 'Rated' : 'Casual'}</span>
          <span className="rounded-md bg-raised px-3 py-1 font-bold">{colorLabel(info.color, false)}</span>
        </div>
        {error ? <p className="mt-4 text-sm text-blunder">{error}</p> : null}
        <button type="button" className="btn-go mt-6 w-full py-3.5 text-lg" onClick={accept} disabled={busy}>
          {status === 'authed' ? (busy ? 'Starting…' : 'Accept and play') : 'Sign up to play'}
        </button>
        {status !== 'authed' ? (
          <p className="mt-3 text-sm text-muted">
            Have an account?{' '}
            <Link
              to="/login"
              className="font-bold text-go-hi hover:underline"
              onClick={() => setReturnTo(`/challenge/${id}`)}
            >
              Log in
            </Link>{' '}
            and you'll come back here.
          </p>
        ) : (
          <Link to="/" className="btn-quiet mt-2 w-full">
            No thanks
          </Link>
        )}
      </section>
    </div>
  );
}
