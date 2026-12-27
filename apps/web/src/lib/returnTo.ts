/**
 * Remembers where to go after logging in, e.g. a friend's challenge link
 * opened while logged out. Kept in sessionStorage (this tab only) so it also
 * survives the round trip through Google sign-in. Only same-site paths are
 * accepted, so a crafted link can't send someone to another website.
 */
const KEY = 'yourshatranj:returnTo';

export function isSafePath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/\\');
}

export function setReturnTo(path: string) {
  if (!isSafePath(path)) return;
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    /* storage blocked: the user just lands on the home page */
  }
}

/** Reads the saved path once and forgets it. */
export function takeReturnTo(): string | null {
  try {
    const path = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return path && isSafePath(path) ? path : null;
  } catch {
    return null;
  }
}
