import { Router } from 'express';
import { puzzleIdSchema, puzzleResultSchema, puzzleSaveSchema } from '@chess/shared';
import type { TokenService } from '../auth/tokens.js';
import type { PuzzleRepo } from '../puzzles.js';
import type { RateLimiter } from '../security/rateLimit.js';
import { type AuthedRequest, requireAuth } from './auth.js';
import { HttpError, parse } from './errors.js';

/**
 * Your own practice puzzles. Everything needs a login and only ever touches
 * the logged-in user's rows. Results are reported by the browser (it runs the
 * engine that judges the answer); that is fine here because a puzzle result
 * changes nothing but your own practice schedule: no rating depends on it.
 */
export function puzzleRouter(deps: { puzzles: PuzzleRepo; tokens: TokenService; limiter: RateLimiter }) {
  const { puzzles, tokens, limiter } = deps;
  const router = Router();
  router.use(requireAuth(tokens));

  router.get('/summary', async (req: AuthedRequest, res) => {
    res.json(await puzzles.summary(req.user!.id));
  });

  router.get('/next', async (req: AuthedRequest, res) => {
    res.json({ puzzle: await puzzles.next(req.user!.id, req.query.any === '1') });
  });

  router.post('/', limiter.middleware('puzzles-save', 30, 600), async (req: AuthedRequest, res) => {
    const input = parse(puzzleSaveSchema, req.body);
    res.json(await puzzles.save(req.user!.id, input.puzzles));
  });

  router.post('/:id/result', limiter.middleware('puzzles-result', 120, 60), async (req: AuthedRequest, res) => {
    const id = parse(puzzleIdSchema, req.params.id);
    const { solved } = parse(puzzleResultSchema, req.body);
    res.json(await puzzles.record(req.user!.id, id, solved));
  });

  router.delete('/:id', async (req: AuthedRequest, res) => {
    const id = parse(puzzleIdSchema, req.params.id);
    if (!(await puzzles.remove(req.user!.id, id))) throw new HttpError(404, 'NOT_FOUND', 'Puzzle not found');
    res.json({ ok: true });
  });

  return router;
}
