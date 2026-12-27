import { type ReactNode, useState } from 'react';
import { Chess } from 'chess.js';
import { Board } from '../components/Board';
import { SoundIcon } from '../components/Icons';
import { type AnimationSpeed, BOARD_THEMES, useSettings } from '../lib/settings';
import { type SoundKind, playSound } from '../lib/sound';

/** A position where captures, checks and castling are all one move away, to try the settings on. */
const PREVIEW_FEN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 1 5';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel p-4 sm:p-5">
      <h2 className="mb-4 text-lg font-extrabold">{title}</h2>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4">
      <span>
        <span className="block font-semibold text-ink">{label}</span>
        {hint ? <span className="block text-sm text-muted">{hint}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${checked ? 'bg-go' : 'bg-line'}`}
      >
        <span
          className={`absolute top-1 left-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : ''}`}
        />
      </button>
    </label>
  );
}

const SPEEDS: { id: AnimationSpeed; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'fast', label: 'Fast' },
  { id: 'normal', label: 'Normal' },
  { id: 'slow', label: 'Slow' },
];

const TEST_SOUNDS: { kind: SoundKind; label: string }[] = [
  { kind: 'move', label: 'Move' },
  { kind: 'capture', label: 'Capture' },
  { kind: 'castle', label: 'Castle' },
  { kind: 'check', label: 'Check' },
  { kind: 'promote', label: 'Promotion' },
  { kind: 'start', label: 'Game start' },
  { kind: 'end', label: 'Game end' },
  { kind: 'lowTime', label: 'Low time' },
  { kind: 'success', label: 'Puzzle solved' },
  { kind: 'fail', label: 'Puzzle missed' },
];

export function Settings() {
  const s = useSettings();
  const [preview, setPreview] = useState(() => new Chess(PREVIEW_FEN));
  const [fen, setFen] = useState(PREVIEW_FEN);
  const last = preview.history({ verbose: true }).at(-1);

  function previewMove(uci: string) {
    const next = new Chess();
    next.loadPgn(preview.pgn());
    try {
      next.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      return false;
    }
    setPreview(next);
    setFen(next.fen());
    return true;
  }

  function resetPreview() {
    const fresh = new Chess(PREVIEW_FEN);
    setPreview(fresh);
    setFen(PREVIEW_FEN);
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-extrabold">Settings</h1>
          <p className="text-sm text-muted">Saved on this device. Changes apply straight away, in every open tab.</p>
        </div>

        <Section title="Board">
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6 lg:grid-cols-3 xl:grid-cols-6">
            {BOARD_THEMES.map((t) => {
              const chosen = s.boardTheme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => s.set({ boardTheme: t.id })}
                  aria-pressed={chosen}
                  className={`rounded-lg bg-raised p-2 text-left transition hover:bg-line ${chosen ? 'ring-2 ring-go-hi' : ''}`}
                >
                  <span className="grid aspect-square w-full grid-cols-4 overflow-hidden rounded" aria-hidden>
                    {Array.from({ length: 16 }, (_, i) => (
                      <span key={i} style={{ background: (Math.floor(i / 4) + i) % 2 === 0 ? t.light : t.dark }} />
                    ))}
                  </span>
                  <span className="mt-1.5 block text-sm font-bold">{t.name}</span>
                </button>
              );
            })}
          </div>
          <Toggle label="Show coordinates" hint="Letters and numbers along the edge of the board." checked={s.coordinates} onChange={(v) => s.set({ coordinates: v })} />
        </Section>

        <Section title="Moves">
          <div>
            <p className="mb-2 font-semibold">Piece animation</p>
            <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Piece animation">
              {SPEEDS.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  role="radio"
                  aria-checked={s.animation === sp.id}
                  onClick={() => s.set({ animation: sp.id })}
                  className={`rounded-md py-2 text-sm font-bold ${s.animation === sp.id ? 'bg-go text-white' : 'bg-raised text-ink hover:bg-line'}`}
                >
                  {sp.label}
                </button>
              ))}
            </div>
          </div>
          <Toggle label="Show legal moves" hint="Dots on the squares a selected piece can go to." checked={s.legalMoves} onChange={(v) => s.set({ legalMoves: v })} />
          <Toggle label="Always promote to a queen" hint="Skip the piece picker when a pawn reaches the last row." checked={s.autoQueen} onChange={(v) => s.set({ autoQueen: v })} />
        </Section>

        <Section title="Sound">
          <Toggle label="Sounds" checked={s.sound} onChange={(v) => s.set({ sound: v })} />
          <div className={s.sound ? '' : 'pointer-events-none opacity-50'}>
            <label className="flex items-center gap-3">
              <SoundIcon className="h-5 w-5 text-muted" muted={s.volume === 0} />
              <span className="sr-only">Volume</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={s.volume}
                onChange={(e) => s.set({ volume: Number(e.target.value) })}
                onPointerUp={() => playSound('move')}
                className="w-full accent-[var(--color-go)]"
              />
              <span className="tabular w-10 text-right text-sm text-muted">{Math.round(s.volume * 100)}%</span>
            </label>
            <div className="mt-4">
              <Toggle
                label="Low-time warning"
                hint="Two short beeps when your clock drops under 10 seconds."
                checked={s.lowTimeWarning}
                onChange={(v) => s.set({ lowTimeWarning: v })}
              />
            </div>
            <p className="mt-4 mb-2 text-sm font-semibold text-muted">Try them</p>
            <div className="flex flex-wrap gap-2">
              {TEST_SOUNDS.map((t) => (
                <button key={t.kind} type="button" className="btn-quiet px-3 py-1.5 text-sm" onClick={() => playSound(t.kind)}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </Section>

        <button type="button" className="btn-quiet" onClick={s.reset}>
          Reset to defaults
        </button>
      </div>

      <aside className="lg:sticky lg:top-6 lg:self-start">
        <div className="panel p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="font-bold">Preview</p>
            <button type="button" className="btn-quiet px-3 py-1.5 text-sm" onClick={resetPreview} disabled={fen === PREVIEW_FEN}>
              Reset board
            </button>
          </div>
          <Board id="settings-preview" fen={fen} movable="both" onMove={previewMove} lastMove={last ? { from: last.from, to: last.to } : null} />
          <p className="mt-3 text-sm text-muted">Move the pieces to try your settings. Captures, checks and castling are one move away.</p>
        </div>
      </aside>
    </div>
  );
}
