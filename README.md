# Above the net

A 4 v 4 volleyball game with Unitree G1 humanoid robots that runs in any browser.
**[Play it at volley.raksky.com](https://volley.raksky.com)**

![The view from the top of a spike: the ring closes on the ball, the dashed line shows where it will go](media/spike.jpg)

| ![Title screen in the golden hour](media/title.jpg) | ![Replay of a block at the net, from the floor](media/replay.jpg) | ![The winners jump under the windows at dusk](media/end.jpg) |
|---|---|---|

## How it plays

You point where the ball should go and press when the ring closes. That is the whole control scheme, for
mouse, touch, keyboard and gamepad.

| Touch | Where | When |
|---|---|---|
| Serve | a spot on the far court | first press tosses, second hits |
| Pass | goes to the setter | press on the ring |
| Set | left, middle or right hitter | press on the ring |
| Spike | a spot on the far court, close to the net is a tip | press on the ring, in slow motion |
| Block | along the net | press as they hit |

Without a press the team still plays, only less precisely. Keys: WASD or arrows aim, Space presses, P pauses,
M mutes, F goes full screen, H hides the interface.

Three ideas hold it together:

- **A match lasts as long as a sunset.** The score moves the sun. By the last point the light has climbed above
  the net, then the lamps come on.
- **The music lives while the ball is in the air.** Every touch lands on a 128 BPM grid and plays the next note, every
  trip over the net moves to the next chord, long rallies add instruments. When the ball drops you hear the hall and the cicadas.
- **The view from the top.** On your spike, time slows down between take-off and contact, and you see the court over the tape.

## See them learn

Behind the third door of the title screen is the lab. No movement in there is played back: six robots play three against
three in a physics simulation that runs in the page. Each of them is driven by the same small network: it feels 29
joints, sees the ball and commands 29 motors, fifty times a second. A slider goes back in time, to the robots that had
hardly practised, and to those that fall over before the first serve; whoever has fallen is put back on its feet.
Click a robot to push it. Slow motion brings a camera next to whoever plays the ball.

![Six learned robots in a rally](media/lab.jpg)

<!-- numbers -->
| Practice, steps | Receive | Set | Spike | Serve | Touches in a rally |
|---|--:|--:|--:|--:|--:|
| none | 0.0 % | 0.0 % | 0.0 % | 0.0 % | 0.0 |
| 12 M | 3.5 % | 2.5 % | 0.0 % | 0.0 % | 0.0 |
| 28 M | 9.8 % | 9.4 % | 8.5 % | 23.4 % | 1.2 |
| 87 M | 61.1 % | 49.1 % | 80.7 % | 93.0 % | 2.5 |
| 244 M | 89.8 % | 88.3 % | 96.9 % | 99.1 % | 7.2 |
| 716 M | 94.7 % | 97.6 % | 96.3 % | 98.3 % | 40.4 |

Balls on target, 3,072 new ones per skill, no noise. Rallies are three against three, until the ball is lost; the longest had 279 touches.
<!-- /numbers -->

A coach shows the moves and shouts who plays where; the network has learned to do it with real motors, real balance and
a ball that never comes quite as planned. It learned all of it on a laptop, in one night, without a graphics card.

The **control room** is for engineers: thirteen knobs from gravity to reaction delay to neurons switched off, each with
hard stops, live measurements, and a test bench that plays a thousand new balls in a few seconds. How it is built, what
counts as a hit, where it breaks and how to train it yourself: [lab/README.md](lab/README.md).

## Run it

```bash
npm ci
npm run dev           # http://localhost:5173
npm test
npm run build         # dist/, the web site
npm run build:single  # dist-single/index.html, the whole game in one file that opens from disk
```

## What is real and what is not

- The robot is the real G1: link lengths, joint axes and joint limits come from the official model, and the forward
  kinematics are tested against MuJoCo.
- In a match the movements are **not** learned. They are procedural: key poses, stepping and jumping rules, and inverse
  kinematics that put the hands on the ball within joint limits.
- In the lab they **are**: a network drives 29 motors in a physics simulation. It corrects a plan that a coach makes from
  the same procedural movements, it knows exactly where the ball is, and nobody has tried it on a real robot.
- The ball flies with gravity, drag and spin, gives way when it is hit, pushes the arms back and bounces off bodies.

## How it is made

| Folder | What is in it |
|---|---|
| `model/` | `build_g1.py` turns the BSD-licensed G1 description into three levels of detail with ambient occlusion, plus `g1.json` |
| `gym/` | `build_gym.py` models the school gym in Blender and bakes four lights per vertex, which the game mixes as the evening goes on |
| `src/rig.js` | forward kinematics and a Levenberg-Marquardt arm and leg solver |
| `src/motion/` | poses, balance, steps, jumps, and the skills built from them |
| `src/match/` | court, ball flight, tactics, rules and timing; no graphics, runs in Node |
| `src/view/` | a renderer on plain WebGL 2: sun shafts, planar floor reflections, soft shadows, film response, cameras |
| `tools/pack.mjs` | packs the meshes: a walk over the triangles, good guesses and an entropy coder, four times smaller than before |
| `tools/levels.mjs` | plays hundreds of matches to see how hard Easy, Normal and Hard are |
| `src/sound/` | every sound is synthesised, there are no audio files |
| `src/main.js` | the director: time, camera, replays, interface |
| `lab/` | the physics simulator, the trainer and the exams, in plain C |
| `src/lab/` | the coach, the practice hall, the control room and its test bench |

The game is about 0.5 MB to download, the lab another 1.5 MB when somebody opens it, and there are no runtime dependencies. `stage.html` is a workbench for light and
poses, it is not part of the build.

Rebuilding the assets is optional:

```bash
git clone https://github.com/mujocolab/mjlab third_party/mjlab
uv run --no-project model/build_g1.py       # robot
blender -b -P gym/build_gym.py -- 512       # hall, 512 light samples per vertex
npm run pack                                # squeeze both into the files that the game loads
```

## Credits and licences

- The idea comes from [humanoid-volleyball](https://github.com/matthewhamilton3141/humanoid-volleyball) by Matthew
  Hamilton, Alexander Nguyen and Elaine Chen, where one G1 learns to spike with reinforcement learning. This game is
  written from scratch and uses none of its motion data or trained policies.
- Code, gym and sound: [MIT](LICENSE).
- G1 geometry and kinematics: BSD 3-Clause, Unitree Robotics, see [model/LICENSE](model/LICENSE).
- Fonts: Dela Gothic One and Sofia Sans Extra Condensed, SIL Open Font License, see [src/ui/fonts](src/ui/fonts).

This is a fan project. It is not affiliated with Unitree Robotics.
