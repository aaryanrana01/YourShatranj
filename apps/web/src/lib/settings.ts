import { create } from 'zustand';

/**
 * Board and sound preferences. They belong to this browser only, so they live
 * in localStorage: no account needed, nothing sent to the server. Every read
 * and write is wrapped in try/catch because private windows can block storage;
 * then the defaults are used and changes last until the tab closes.
 */

export interface BoardTheme {
  id: string;
  name: string;
  light: string;
  dark: string;
  /** Last-move highlight, drawn over both square colours. */
  highlight: string;
}

export const BOARD_THEMES: BoardTheme[] = [
  { id: 'green', name: 'Club green', light: '#edeed1', dark: '#779952', highlight: 'rgba(246, 236, 92, 0.55)' },
  { id: 'walnut', name: 'Walnut', light: '#f0d9b5', dark: '#b58863', highlight: 'rgba(205, 210, 106, 0.7)' },
  { id: 'ocean', name: 'Ocean', light: '#dee3e6', dark: '#7a9bb4', highlight: 'rgba(155, 199, 0, 0.45)' },
  { id: 'slate', name: 'Slate', light: '#d9d9d9', dark: '#8c8c8c', highlight: 'rgba(250, 210, 90, 0.55)' },
  { id: 'rosewood', name: 'Rosewood', light: '#f2dcd2', dark: '#b5706a', highlight: 'rgba(255, 220, 120, 0.6)' },
  { id: 'night', name: 'Night', light: '#8f9cb0', dark: '#4b5a72', highlight: 'rgba(120, 190, 255, 0.45)' },
];

export type AnimationSpeed = 'off' | 'fast' | 'normal' | 'slow';
export const ANIMATION_MS: Record<AnimationSpeed, number> = { off: 0, fast: 100, normal: 180, slow: 300 };

export interface Settings {
  boardTheme: string;
  sound: boolean;
  /** 0 to 1 */
  volume: number;
  coordinates: boolean;
  legalMoves: boolean;
  animation: AnimationSpeed;
  /** Promote straight to a queen instead of showing the piece picker. */
  autoQueen: boolean;
  /** A warning beep when your own clock drops under 10 seconds. */
  lowTimeWarning: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  boardTheme: 'green',
  sound: true,
  volume: 0.7,
  coordinates: true,
  legalMoves: true,
  animation: 'normal',
  autoQueen: false,
  lowTimeWarning: true,
};

const KEY = 'yourshatranj:settings';

/** Keeps only known keys with the right types, so an old or hand-edited value can't break the app. */
export function sanitize(raw: unknown): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.boardTheme === 'string' && BOARD_THEMES.some((t) => t.id === r.boardTheme)) out.boardTheme = r.boardTheme;
  if (typeof r.sound === 'boolean') out.sound = r.sound;
  if (typeof r.volume === 'number' && Number.isFinite(r.volume)) out.volume = Math.min(1, Math.max(0, r.volume));
  if (typeof r.coordinates === 'boolean') out.coordinates = r.coordinates;
  if (typeof r.legalMoves === 'boolean') out.legalMoves = r.legalMoves;
  if (typeof r.animation === 'string' && r.animation in ANIMATION_MS) out.animation = r.animation as AnimationSpeed;
  if (typeof r.autoQueen === 'boolean') out.autoQueen = r.autoQueen;
  if (typeof r.lowTimeWarning === 'boolean') out.lowTimeWarning = r.lowTimeWarning;
  return out;
}

function load(): Settings {
  try {
    const text = localStorage.getItem(KEY);
    return text ? sanitize(JSON.parse(text)) : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function save(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: the change still applies until the tab closes */
  }
}

interface SettingsStore extends Settings {
  set: (patch: Partial<Settings>) => void;
  reset: () => void;
}

export const useSettings = create<SettingsStore>((setState, get) => ({
  ...load(),
  set: (patch) => {
    const next = sanitize({ ...pick(get()), ...patch });
    save(next);
    setState(next);
  },
  reset: () => {
    save(DEFAULT_SETTINGS);
    setState({ ...DEFAULT_SETTINGS });
  },
}));

function pick(s: Settings): Settings {
  return {
    boardTheme: s.boardTheme,
    sound: s.sound,
    volume: s.volume,
    coordinates: s.coordinates,
    legalMoves: s.legalMoves,
    animation: s.animation,
    autoQueen: s.autoQueen,
    lowTimeWarning: s.lowTimeWarning,
  };
}

/** The current board theme (falls back to the first one). */
export function useBoardTheme(): BoardTheme {
  const id = useSettings((s) => s.boardTheme);
  return BOARD_THEMES.find((t) => t.id === id) ?? BOARD_THEMES[0]!;
}

// Another tab changed the settings: follow it, so every open tab looks the same.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) useSettings.setState(load());
  });
}
