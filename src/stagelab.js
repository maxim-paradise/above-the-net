// Still pictures of the gym with a match frozen in it. Used while authoring, not shipped with the game.
import gymBlob from '../gym/gym.bin?url';
import meta from '../model/g1.json';
import far from '../model/g1.bin?url';
import near from '../model/g1-near.bin?url';
import { Rig } from './rig.js';
import { Match } from './match/match.js';
import { World, QUALITY } from './view/world.js';
import { Actors } from './view/actors.js';

window.keepDrawing = true;
const load = async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer());
const [gym, ...g1] = await Promise.all([load(gymBlob), load(far), load(near)]);
const world = new World(document.querySelector('#c'), QUALITY[new URLSearchParams(location.search).get('q') ?? 'high']), actors = new Actors(world);
world.load(gym);
actors.load({ far: g1[0], near: g1[1] });
world.resize(innerWidth, innerHeight);
const rig = new Rig(meta);
let match, seed;
window.world = world;
window.actors = actors;
/** Play a match without pictures until `at` seconds, or until `until(match)`. */
window.play = (at, s = 1, until = null) => {
  if (!match || seed !== s || match.t > at) { match = new Match(rig, { seed: s, target: 25, user: null, levels: [1, 1] }); match.start(); seed = s; match.on((type, e) => { if (type === 'net') actors.net.hit(e.at[1], e.at[2], (e.speed || 1) * 1.6); }); }
  while (match.t < at) {
    match.advance(1 / 60);
    actors.net.update(1 / 60, match.balls.map((b) => b.p));
    if (until?.(match)) break;
  }
  window.match = match;
  return match;
};
window.pose = () => {
  match.players.forEach((p, i) => actors.robot(i, p.body.pose, p, null));
  match.balls.forEach((b, i) => actors.ball(i, b.p, b.q, b.flat));
};
window.view = ({ eye, at, fov = 38, evening = 0, lamps = 0, match: when = null, seed: s = 1 }) => {
  if (when !== null) window.play(when, s);
  if (match) window.pose();
  world.evening.lamps.fill(lamps);
  world.camera.fov = fov;
  world.camera.position.set(...eye);
  world.camera.lookAt(...at);
  world.camera.update();
  for (let i = 0; i < 8; i++) { actors.update(0, 3); world.render({ evening, time: 3 }); }
};
window.shot = (s) => { window.view(s); const e = world.gl.gl.getError(); return e ? 'gl error ' + e : null; };
window.ready = true;
