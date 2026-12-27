import { Chess } from 'chess.js';
import { useSettings } from './settings';

/**
 * Game sounds, made in code with the browser's Web Audio API instead of audio
 * files: nothing to download, no licensing questions, and each sound is a few
 * lines that can be tuned. Browsers only allow audio after the user has
 * clicked or pressed a key on the page, so the audio engine starts on the
 * first such gesture.
 */

export type SoundKind = 'move' | 'capture' | 'castle' | 'check' | 'promote' | 'start' | 'end' | 'lowTime' | 'success' | 'fail';

/**
 * Which sound a move deserves, judged from the position before it.
 * Check wins over everything (it's the most important thing to hear), then
 * promotion, castling and capture. Unknown or illegal input gives a plain move sound.
 */
export function classifyMove(fenBefore: string, uci: string): SoundKind {
  try {
    const chess = new Chess(fenBefore);
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' });
    if (chess.inCheck()) return 'check';
    if (move.isPromotion()) return 'promote';
    if (move.isKingsideCastle() || move.isQueensideCastle()) return 'castle';
    if (move.isCapture()) return 'capture';
    return 'move';
  } catch {
    return 'move';
  }
}

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) {
    try {
      ctx = new Ctor();
      master = ctx.createGain();
      master.connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

// Start (or resume) audio on the first click or key press.
if (typeof window !== 'undefined') {
  const unlock = () => {
    audio();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

/** A short burst of filtered noise: the "knock" of a wooden piece on a board. */
function knock(ac: AudioContext, at: number, freq: number, gain: number, length = 0.07) {
  const frames = Math.floor(ac.sampleRate * length);
  const buffer = ac.createBuffer(1, frames, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / frames, 4);
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 1.4;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(master!);
  src.start(at);
}

/** A soft sine tone with a quick fade, for chimes and beeps. */
function tone(ac: AudioContext, at: number, freq: number, gain: number, length: number, type: OscillatorType = 'sine') {
  const osc = ac.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(g).connect(master!);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

export function playSound(kind: SoundKind) {
  const { sound, volume } = useSettings.getState();
  if (!sound || volume <= 0) return;
  const ac = audio();
  if (!ac || !master || ac.state !== 'running') return;
  master.gain.value = volume;
  const t = ac.currentTime + 0.005;
  switch (kind) {
    case 'move':
      knock(ac, t, 1500, 1.6);
      break;
    case 'capture':
      knock(ac, t, 900, 2.2, 0.09);
      knock(ac, t + 0.035, 1800, 1.2);
      break;
    case 'castle':
      knock(ac, t, 1500, 1.4);
      knock(ac, t + 0.09, 1300, 1.4);
      break;
    case 'check':
      knock(ac, t, 1500, 1.4);
      tone(ac, t + 0.01, 880, 0.18, 0.18, 'triangle');
      tone(ac, t + 0.09, 1175, 0.14, 0.22, 'triangle');
      break;
    case 'promote':
      knock(ac, t, 1500, 1.4);
      tone(ac, t + 0.02, 660, 0.14, 0.15);
      tone(ac, t + 0.1, 880, 0.14, 0.15);
      tone(ac, t + 0.18, 1320, 0.12, 0.25);
      break;
    case 'start':
      tone(ac, t, 523, 0.16, 0.25);
      tone(ac, t + 0.12, 784, 0.16, 0.35);
      break;
    case 'end':
      tone(ac, t, 784, 0.16, 0.25);
      tone(ac, t + 0.14, 523, 0.16, 0.45);
      break;
    case 'lowTime':
      tone(ac, t, 1000, 0.12, 0.08, 'square');
      tone(ac, t + 0.16, 1000, 0.12, 0.08, 'square');
      break;
    case 'success':
      tone(ac, t, 659, 0.14, 0.14);
      tone(ac, t + 0.08, 988, 0.14, 0.14);
      tone(ac, t + 0.16, 1319, 0.12, 0.3);
      break;
    case 'fail':
      tone(ac, t, 220, 0.14, 0.18, 'triangle');
      tone(ac, t + 0.12, 185, 0.14, 0.28, 'triangle');
      break;
  }
}
