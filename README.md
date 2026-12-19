# SLOPES

SLOPES is a 3D freeski game that runs in the browser. Race down a mountain, hit jumps and rails, and chain grabs, spins and flips for score.

**Play it:** https://www.slopes-game.com

https://github.com/user-attachments/assets/4a188112-532e-4648-b3dd-4757d3ce6b3b

## Courses

| Course | Difficulty |
|---|---|
| Bluebird | Easy |
| Sundial Cut | Intermediate |
| Razorback | Expert |

New players can start with **Tutorial**. It teaches speed, carving, braking, jumps, grabs, spins and flips in 7 short lessons.

## Controls

A gamepad is the main input. The default layout is **Hybrid**. You can change the layout, calibrate the pad and remap buttons in **Controls**.

| Action | Gamepad (Hybrid) | Keyboard |
|---|---|---|
| Speed / tuck | RT | W or ↑ |
| Brake | LT | S or ↓ |
| Steer | Left stick | A / D or ← / → |
| Jump (hold to load, release to pop) | A | Space |
| Grab | LB | J |
| Spin | Right stick ← / → | E |
| Flip | Right stick ↑ / ↓ | H |
| Ski switch | B | X |
| Pause | Start | Esc |
| Restart run | Select | R |

The **Arcade** and **Flick** layouts move jump and rotation to other inputs. If you fall, the skier gets back up and the run continues.

## Run it locally

You need [Bun](https://bun.sh).

```sh
bun install
bun dev
```

Other scripts:

- `bun run build` makes a static build in `dist/`.
- `bun run typecheck` checks the TypeScript.
- `bun run preview` serves the build.

## Deploy

Each push to `main` deploys the site to Railway. Railway runs `bun install --frozen-lockfile && bun run build` and serves `dist/` as a static website.

## License

MIT. See [LICENSE](LICENSE).
