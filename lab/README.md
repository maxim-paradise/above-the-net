# The lab

Four volleyball skills, learned by one small network in simulation and running live on the page. This file is for
people who want to know how it is built, how good it really is, and where it breaks.

<!-- numbers -->
<!-- /numbers -->

## The system

```mermaid
flowchart LR
  subgraph offline [On a laptop]
    C[Coach<br>src/lab/coach.js] -->|sessions: movements and balls| B[(book.bin)]
    B --> T[Trainer<br>train.c, task.h, sim.h]
    T -->|checkpoints| G{Exam<br>grade.mjs}
    G -->|second opinion| M[MuJoCo<br>second.c]
    G --> R[(results.json)]
    T --> K[pack.py<br>8 bits per weight] --> N[(nets.bin)]
  end
  subgraph page [In the browser, only when somebody opens the lab]
    N --> W[Simulator and network<br>live.wasm]
    C2[The same coach] -->|0.36 s ahead| W
    W --> V[Renderer]
    P[Control room] -->|13 knobs with stops| W
    P --> H[Test bench<br>up to 4 threads]
    R --> P
  end
```

Three decisions carry it:

1. **One simulator, written once.** `sim.h` and `task.h` are plain C. The trainer compiles them for eight robots per
   instruction, the page gets the same files as WebAssembly for four, and a browser without SIMD gets them for one.
   There is no export step in which physics, senses or rules could drift apart.
2. **The network corrects, it does not invent.** A coach plans each ball with the game's own movement code. Inverse
   dynamics turn the plan into torques, and the network adds what the plan does not know: balance, contact, and where
   this ball really is. That is why a laptop is enough.
3. **What is examined is what is shipped.** The exam runs the packed networks in the page's own simulator, through the
   page's own test bench. `results.json` holds the checksum of `nets.bin`, and a test fails if they do not match.

### The parts and what they promise

| Part | Takes | Gives | Promise |
|---|---|---|---|
| `sim.h` | motor targets | the next 2.5 ms | the same step as MuJoCo, checked by `check.py` |
| `task.h` | a session of the coach | senses, reward, verdict | no page or trainer code inside |
| `train.c` | sessions | checkpoints | PPO on the CPU, no Python, resumes from any checkpoint |
| `live.c` | knobs, pages of the coach, balls | robots, neurons, verdicts | clamps every knob, ignores numbers that are none |
| `src/lab/practice.js` | seconds | poses, events | a robot whose numbers explode starts again |
| `src/lab/bench.js` | settings, ball numbers | a score | the same settings give the same score |
| `src/lab/knobs.js` | anything | allowed values | the only list of knobs; page, links and tests read it |

## The task

29 joints, 50 decisions a second, 400 steps of physics a second. The network (384, 256, 128 neurons, one for all four
skills) gets 232 numbers: posture and speeds of the robot, the coach's pose now and a third of a second ahead, and
place and speed of the ball. It returns 29 corrections to the motors' targets. It does not get camera pictures.

A ball counts only if all of this is true:

| Skill | On target means |
|---|---|
| Receive | forearms or hands only, then down through 1.38 m within 0.65 m of the setter |
| Set | hands or wrists only, then down through 1.70 m within 0.65 m of the hitter |
| Spike | hand or wrist only, over a 1.5 m net, into a court of 4.5 by 5.2 m |
| Serve | the same, from behind the back line; the toss is given, the ball leaves the hands on its planned path |

Any other part of the body on the ball is a fault. A robot that has fallen misses the balls that were meant for it.

## Three against three

In a rally, six robots play one ball, and all of it is learned movement. Every robot has a simulator of its own, so the
ball changes hands: position, speed and spin with which it leaves one robot are what the next one gets. `rally.js`
decides who plays and where the ball should go, like a coach who shouts from the bench, and it plans in two steps:

1. **Before the touch.** The next player starts to move for the ball as it was planned.
2. **After the touch.** The real ball is always a little different. The coach goes back to 0.08 s after the touch, plans
   again from there, and overwrites what the network had seen of the future.

The second step made the difference. When the coach could only correct itself 0.36 s after the touch, a rally had 3
touches on average; with the same network and the correction after 0.1 s it had 12. Every other training session now has such
sudden news in it, and the last third of the practice book was recorded in real rallies (`rallies.mjs`), because
they lead to balls that no coach would think of. The coach also learns during play how balls really leave the hands, and aims accordingly.

## The control room

Open the lab and press the button with the sliders, or add `?lab=pro` to the address. Thirteen knobs change the world,
the robot or the network while it plays; the test bench then plays up to 3,000 balls without pictures and reports the
share on target with Wilson's 95 % interval. The hills behind the sliders are the same measurement, made in advance.

Every knob has hard stops in two places, in `knobs.js` for the page and in `live.c` for the simulator, and a test that
compares them. Links carry settings as text and go through the same filter.

## Do it again

```bash
make -C lab book train     # sessions, then training; stop whenever you like
make -C lab exam second    # new balls, in this simulator and in MuJoCo
make -C lab release NETS="run/000250.bin run/last.bin"   # the exam decides whether they get onto the page
node lab/grade.mjs exam lab/nets.bin 3072                 # or examine what is there
```
