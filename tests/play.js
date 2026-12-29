import { readFileSync } from 'node:fs';
import { Rig } from '../src/rig.js';
import { Match } from '../src/match/match.js';

export const rig = new Rig(JSON.parse(readFileSync(new URL('../model/g1.json', import.meta.url), 'utf8')));

/** Play one match at 60 Hz and hand every frame and event to the caller. */
export function play({ seed = 1, target = 3, levels = [1, 1], user = null, limit = 400, see, on, press }) {
  const m = new Match(rig, { seed, target, levels, user });
  const log = [];
  m.on((type, e) => { log.push({ type, e, t: m.t }); on?.(m, type, e); });
  m.start();
  while (m.phase !== 'over' && m.t < limit) { press?.(m); m.advance(1 / 60); see?.(m); }
  return { m, log };
}
