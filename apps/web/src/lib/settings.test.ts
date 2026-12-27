import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, sanitize } from './settings';

describe('settings', () => {
  it('falls back to the defaults for missing or broken data', () => {
    expect(sanitize(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitize('nonsense')).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values and drops unknown or wrongly typed ones', () => {
    const s = sanitize({ boardTheme: 'walnut', sound: false, animation: 'slow', extra: 1, coordinates: 'yes', boardColour: 'x' });
    expect(s.boardTheme).toBe('walnut');
    expect(s.sound).toBe(false);
    expect(s.animation).toBe('slow');
    expect(s.coordinates).toBe(DEFAULT_SETTINGS.coordinates);
    expect(s).not.toHaveProperty('extra');
  });

  it('rejects unknown themes and keeps the volume between 0 and 1', () => {
    expect(sanitize({ boardTheme: 'neon' }).boardTheme).toBe(DEFAULT_SETTINGS.boardTheme);
    expect(sanitize({ volume: 5 }).volume).toBe(1);
    expect(sanitize({ volume: -2 }).volume).toBe(0);
    expect(sanitize({ volume: Number.NaN }).volume).toBe(DEFAULT_SETTINGS.volume);
  });
});
