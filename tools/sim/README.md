# Headless playtest harness

The harness plays the real `index.html` in headless Chromium, in the
deterministic test client (`window.advanceTime`). A bot sits in the pilot's seat
and uses only the inputs a player has: a movement vector, dash and Overload.
Runs are seeded, so the same command gives the same numbers every time.

```
npm run sim -- --seeds 1-12 --skills novice,average,expert --max 1000 --out tools/sim/out/now.json
npm run sim -- --ref <commit> --seeds 1-12 --skills average        # replay an older balance
npm run sim:check                                                   # fail if a metric leaves its band (32 seeds x 3 skills + pilots: about 90 min on 4 cores)
```

| Flag | Default | Meaning |
|---|---|---|
| `--seeds` | `1-12` | Seed list or ranges, e.g. `1-8,20` |
| `--pilots` | `striker` | `striker,tempest,warden,reaper,echo` |
| `--diffs` | `veteran` | `recruit,veteran,nightmare` |
| `--skills` | `average` | `novice,average,expert` (see `metrics.mjs`). Override any knob for an experiment: `expert:policy=planner`, `average:sight=420` |
| `--max` | `900` | Stop a run at this many seconds (the finale spawns at 720) |
| `--endless` | off | Keep playing after a win |
| `--workers` | `4` | Parallel pages |
| `--samples` | off | Keep per-second telemetry in the output |
| `--ref` | working tree | Play `index.html` from a git ref |
| `--out` | none | Write the summary and every run record as JSON |

## Files

- `bot.mjs` is the in-page autopilot and card policy. Skill is perception and
  reflexes (reaction interval, sight range, how many rounds it reads, how
  reliably it dashes), never cheating.
- `run.mjs` runs the batch and prints a summary.
- `metrics.mjs` has the skill presets and the summary metrics.
- `check.mjs` and `targets.json` are the balance gate.

## Reading the summary

- **win**: the Architect was destroyed. **death**: hull hit zero. Anything else
  timed out at `--max`.
- **tension/min**: of the runs still alive in that minute, the share that
  dipped under 35% hull. A run of zeros is a dead zone where nothing threatens
  the player.
- **med minHP**: the median lowest hull in each minute.
- **one-shot deaths**: a death within about a second of being above 60% hull.
  The target is zero.
- **finale fight**: seconds from the Architect spawning (12:00) to its death.

The baseline before the rebalance is commit `df25867`
(`--ref df25867`), the harness on the original balance.
