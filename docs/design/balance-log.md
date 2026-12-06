# Balance log

Each round names one problem, the change made, and seeded sim numbers before and
after. Reproduce any row with the command shown. Baseline = commit `df25867`
(the harness on the original balance).

## Round 1: give the game its brakes back

**Problem.** Bots of every skill won, and from minute 4 on nothing could touch
them. Power fed kills, kills fed XP, XP fed power. Runs ended at level 110+ with
every line maxed and all nine evolutions owned. The Architect died 2 seconds
after spawning.

**Changes.**

1. `xpRequired(level)`: the first 10 levels keep the old pacing, then the
   requirement climbs so income can't outrun it. Runs now end at level 35–47.
2. `hpScale`: a smooth step (`HP_LATE`, 2:00 → 10:00) multiplies hulls by up
   to 5x, so the ratio of build damage to enemy hull stays roughly level instead
   of growing 15x between minutes 2 and 5.
3. `HIT_CAP = 0.4`: after armour, no single hit takes more than 40% of max hull.
   Once enemies could reach the pilot again, volatile elites and Void Reaper
   strikes were killing from full hull in one frame.
4. `lateDensity`: up to 1.8x spawn rate from 4:00 to 11:00, to fight the Act II lull.
5. Architect hull index 4.25 → 3.2, so the finale is a climax and not a slog
   under the new hull curve.

**Results** (VETERAN, STRIKER, `--max 1000`; before = seeds 1–12, after = seeds 1–24):

| Bot | Win before | Win after | Level at end, before → after | Evolutions, before → after | Finale fight, before → after |
|---|---|---|---|---|---|
| novice | 67% | 0% (seeds 1–12) | 91 → 29 | 6.2 → 1.3 | 2 s → n/a |
| average | 92% | 38% | 117 → 40 | 8.2 → 3.1 | 2 s → 35–88 s |
| expert | 83% | 63% | 108 → 44 | 7.6 → 3.5 | 2 s → 18–187 s (median 76) |

**Independent audit on held-out seeds 25–40** (not used for tuning): average
94% → 38%, expert 100% → 63%, zero one-shot deaths, finale 27–172 s. The win
rates hold. Findings carried into round 2:

- Tension in minutes 3–9 is 7–13% for the average bot. That's below the 15–60%
  band, so the Act II lull is still there.
- Spawning slows 2.8x during every boss fight, which quietly cancels the
  density ramp. Bosses are alive 20–47% of Act II.
- The Architect causes about 40% of average-bot deaths. The run reads as an
  easy middle followed by a wall.
- Under `HIT_CAP`, late big hits are all at the cap, so extra max hull no longer
  buys an extra hit, but the card preview still sells it as effective hull.
- Bot gaps that make the game look harder than it is: it doesn't use pylons as
  cover, doesn't capture nodes, reads homing rounds as straight lines, and the
  novice picks cards at random.

Tension (share of live runs under 35% hull, per minute, average bot):

```
before  0  8 25  0  0  0  0  0  0  0  0  0  0
after   0  8 33 27  0 13  0  0  0 29 14  0 29 67
```

Other pilots, average bot, seeds 1–8:

| Pilot | Win before | Win after | Level before → after |
|---|---|---|---|
| TEMPEST | 100% | 13% | 125 → 39 |
| WARDEN | 100% | 13% | 124 → 35 |
| REAPER | 100% | 50% | 129 → 46 |
| ECHO | 63% | 13% | 85 → 31 |

**What it didn't fix (next rounds).**

- **Act II lull.** Minutes 5–9 still have zero tension for the expert bot. A
  settled build rarely gets touched, and the density ramp barely moved it.
  Next: authored mid-game encounters (encircling swarm waves) that force a
  breakout, rather than more of the same trickle.
- **Pilot spread.** REAPER and STRIKER are well ahead of WARDEN, TEMPEST and ECHO.
- **Expert vs average gap** is real but small in Act I. The opening is decided
  more by draws than by play.

Reproduce:

```
node tools/sim/run.mjs --ref df25867 --seeds 1-12 --skills novice,average,expert --max 1000
node tools/sim/run.mjs --seeds 1-12 --skills novice,average,expert --max 1000
```
