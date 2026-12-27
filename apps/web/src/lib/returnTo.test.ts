import { describe, expect, it } from 'vitest';
import { isSafePath } from './returnTo';

describe('return-to-after-login paths', () => {
  it('accepts paths on this site', () => {
    expect(isSafePath('/challenge/abcDEF1234')).toBe(true);
    expect(isSafePath('/friend')).toBe(true);
  });

  it('rejects anything that could lead to another website', () => {
    expect(isSafePath('https://evil.example')).toBe(false);
    expect(isSafePath('//evil.example')).toBe(false);
    expect(isSafePath('/\\evil.example')).toBe(false);
    expect(isSafePath('javascript:alert(1)')).toBe(false);
  });
});
