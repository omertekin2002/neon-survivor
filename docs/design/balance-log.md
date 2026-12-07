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

## Round 2: kill the Act II lull

**Problem.** The round 1 audit found tension of 7–13% in minutes 3–9. Digging in
with new telemetry turned up the cause: bots collected **about 400 powerups a
run**, including ~90 ANNIHILATEs and ~100 CRYO BURSTs. Something froze or wiped
the screen every few seconds. Three things fed the flood:

- Elites dropped a powerup 45% of the time.
- The elite rate sat at its 40% cap from about 3:00, because the "starving
  field" boost was almost always on.
- Every boss fight cut spawns 2.8x, and a boss is alive about a quarter of Act II.

**Bot rebuilt first.** The force-field bot played *worse* with a wider view:
distant crowds pushed it into near ones. It's now a short-horizon planner. It
tries 16 headings, projects every visible threat 0.15/0.35/0.6 s ahead, and
takes the safest one. It dashes only when the landing spot is clearly better
than walking, and it walks around corrosive ground. The expert preset was
recalibrated so it beats average on 24 seeds.

With the better bot, round 1's balance was still too easy: **83% wins for both
average and expert, and zero tension from 4:00 to 12:00**. Skill made no
difference.

**Changes.**

1. `dropPickup()`: elite and crate powerups share an 8 s cooldown
   (`PICKUP_DROP_GAP`). Boss bounties and nodes are earned events and skip it.
   Result: about 65–90 powerups in a full winning run (about one every 9–10 s)
   instead of 400, and 13–36 in runs that end early.
2. `ELITE_RATE_CAP` goes from 0.40 to 0.18, and the "starving" boost from 2x to 1.3x.
3. `VOLATILE_R`: the volatile death blast shrinks from 165 px to 130 px.
4. `bossSpawnCut()`: the 2.8x spawn cut fades to 1.5x between 4:00 and 7:00.
5. `HIT_CAP` is now measured against a reference hull (`refHull`: starting hull
   grown on the clock, never above your max hull), and armour applies after the
   cap. Buying hull buys extra hits again, which `tests/balance.spec.js` checks.
6. Retune: `HP_LATE` drops to 2 and is spread over 3:20–10:00. The Architect
   index goes from 3.2 to 2.6.

**Results** (VETERAN, STRIKER, `--max 1000`, new bot for both columns):

| Bot | Round 1 | Round 2 |
|---|---|---|
| novice (seeds 1–12) | n/a | 8% win, median death 3:42 |
| average (1–24) | 83% win | 29% win |
| expert (1–24) | 83% win | 58% win |
| one-shot deaths | 0 | 0 |

Tension per minute, average bot:

```
round 1   0  8 17  5  0  0  0  5  5  5  5  5  0
round 2   0  4 17 24 43 47 57 27 30 40 13  0  0
```

Deaths for the average bot are now spread from 4:00 to 10:30 instead of
clustering in the opening and at the finale. The finale lasts 29–86 s for
average and 25–230 s for expert.

**Independent audit on held-out seeds 25–40.** The audit agent's findings
were mixed:

- **Average bot:** wins 44% (7/16).
- **Expert bot:** also 44%, made up of 7 wins, 6 deaths and **3 stalls**. In a
  stall the bot circled the Architect at full hull for about 280 s without
  enough damage to kill it.
- **Combined seeds 1–40:** average about 35%, expert about 53%.

That makes the "expert beats average" result from seeds 1–24 partly overfit:
the expert preset was calibrated on those seeds. The skill gap is real at 1–24
but is zero on held-out seeds. The gate bands in `targets.json` were also
widened to fit this round's results (expert floor 0.45 → 0.40, average level
30 → 28), which is now recorded here.

Held-out tension also has gaps:

- **Average bot, minutes 3–10:** 19 27 31 36 10 11 33 33%. Minutes 7–8 dip
  below the 15% floor.
- **Expert bot, minutes 3–10:** 0–13% through Act II.

Pilot spread with the new bot (average, seeds 25–32):

| Pilot | Win rate |
|---|---|
| ECHO | 63% |
| STRIKER | 44% |
| REAPER | 38% |
| TEMPEST | 13% |
| WARDEN | 0% |

**Open issues (round 3).**

- **The finale can stall.** It must always resolve: add an Architect damage
  clock or enrage.
- **Pilot parity.** WARDEN's damage scaling and TEMPEST's early fragility. Gate
  all five pilots.
- **Bot blind spots** that bias the numbers:
  - It ignores nodes and pylons.
  - It reads homing rounds as straight lines.
  - Its skill knobs are re-rolled per decision, which blurs the levels.
  - Average and expert pick cards the same way.

Also carried over:

- Expert tension falls to 0–11% after 7:00. Experts cruise through late Act II.
- Both win rates sit a few points under their bands. That's within 24-seed
  noise, but the next round should ease minutes 4–7 for the average bot.
- Pilot spread hasn't been re-measured with the new bot.

Reproduce:

```
node tools/sim/run.mjs --ref d72ac33 --seeds 1-24 --skills average,expert --max 1000   # round 1
node tools/sim/run.mjs --seeds 1-24 --skills average,expert --max 1000                 # round 2
```

## Round 3: a finale that always ends, pilot parity, a fairer bot

**Bot changes first** (all from the round 2 audit):

- It captures OVERCHARGE nodes. The node is marked on the HUD, and each skill
  level goes for it at a different rate: novice 30%, average 70%, expert 100%.
- It treats pylons as solid.
- It reads each enemy round once for the whole flight instead of re-rolling
  every decision. This makes `bulletSense` mean what it says.
- The novice "casual" policy reads the cards half the time instead of picking
  at random.

These changes made the game easier for the bots, because nodes give a heal, a
level and a powerup.

An early reading that "evolutions are a trap" was retracted after the audit.
The expert bot's 'planner' draft lost more runs than greedy drafting (56% vs
81% wins, seeds 1–16), but that came from how the bot drafted, not from the game:

- The planner's bonus (+0.12, added once per matching recipe) swamped the
  card-gain estimate.
- The bonus pushed the bot into lines that `estimatedDPS` can't value.

The real design finding points the other way. Greedy bots already finish 3.7–5.1
evolutions, because evolution cards are taken the moment they appear. Evolutions
arrive almost free instead of being a commitment.

**Game changes.**

1. **Meltdown** (`meltdownMult`): from 100 s into the Architect fight, its core
   takes +1x damage per 30 s, with a toast warning. Combined with overtime
   enrage, the finale always resolves.
2. **WARDEN** gun goes from 9.5 × 2.0 to 12.5 × 2.2. Average-bot WARDENs had a
   fifth of STRIKER's end damage and won 19% of runs.
3. **TEMPEST** hull goes from 84 to 96. Half its deaths came before 3:05.
4. **`HP_LATE`** goes from 2 to 2.5, offsetting the stronger bot.

**Results** (VETERAN, seeds 1–16, `--max 1000`, current bot for both columns):

| | Before round 3 changes | After |
|---|---|---|
| STRIKER average | 63% | 38% |
| TEMPEST average | 38% | 44% |
| WARDEN average | 19% | 56% |
| REAPER average | 56% | 56% |
| ECHO average | 56% | 44% |
| STRIKER expert | 81% | 75% |
| STRIKER novice | 25% | 38% |
| finale stalls (timeouts) | yes | none; longest fight 255 s |

- **Pilot spread** narrowed from 19–63% to 38–56%. Every pilot is inside the
  average band.
- **One-shot deaths:** none.
- **Tests:** 39/39 pass, including a new meltdown test.

**Known misses.**

- **The novice bot wins too often** (38% against a 0–20% target). It now
  captures some nodes and reads cards. Novice and average overlap within
  16-seed noise. This is marked `warnOnly` in `targets.json` instead of
  widening the band.
- **Expert tension in Act II is 0–8%.** Experts cruise between bosses.
- **Evolutions are a trap**, as described above.

**Independent audit on held-out seeds 25–40** (pooled with seeds 1–16, 32 seeds):

| | Seeds 1–16 | Seeds 25–40 | Pooled | Target |
|---|---|---|---|---|
| STRIKER average | 38% | 69% | 53% | 30–55 |
| TEMPEST average | 44% | 25% | 34% | 30–55 |
| WARDEN average | 56% | 50% | 53% | 30–55 |
| STRIKER expert | 75% | 100% | 88% | 60–85 |
| STRIKER novice | 38% | 25% | 31% | 0–20 |

16-seed results swung by up to 31 points between seed sets, so 16 seeds is not
enough to make a claim. From round 4 on, claims use 32 seeds.

What the audit found on held-out seeds:

- **Pilot parity:** the real spread is about 34–53% pooled, not 38–56%.
- **Expert tension:** 0% in every minute.
- **Finale:** none of 43 Architect fights killed a bot. It always resolves, but
  it isn't yet an exam.
- **Levels and evolutions:** winners reach level 42–56 with 3.7–5.1 evolutions,
  above the 35–50 and 2–4 targets.
- **Gate bands:** the bands in `targets.json` had drifted wider than
  philosophy.md. Round 4 should gate against the philosophy's bands.

Round 4 priorities:

1. Make the late game and finale bite for strong builds. Targets: expert at
   most 85% wins, expert tension at least 15%.
2. Fix TEMPEST's 2:00–3:40 cliff, with something other than more hull.
3. Fix the sim: make the planner draft selectable with a sane bonus, make the
   novice truly casual, and use 32 seeds per claim.

## Round 4: make strong builds sweat, and measure properly

**Method.** Every claim now uses 32 seeds: 1–16 plus 25–40. Half of those
seeds were never used for tuning.

The novice card policy is now truly casual. It picks at random 70% of the
time and doesn't know what evolutions are. The expert's evolution-chasing
draft can be selected with `expert:policy=planner`. It commits to the one
recipe furthest along, with a small +0.03 nudge.

**Changes.**

1. **`DMG_LATE`:** enemy damage climbs an extra 50% between 6:00 and 12:00.
   The hit cap keeps any single hit survivable.
2. **`XP_LATE_K`:** goes from 0.06 to 0.075. The mean level over all runs
   dropped to 37, but winners still land at level 44–54. See the audit below.
3. **Architect:** hull index goes from 2.6 to 3.0. The damage index was also
   raised from 4.25 to 5, then reverted. Every Architect shot already exceeds
   `HIT_CAP`, so the change did nothing.
4. **TEMPEST:** gets 10% armour.

**Results** (VETERAN, 32 seeds; before = round 3, pooled audit numbers):

| | Round 3 | Round 4 | Target |
|---|---|---|---|
| STRIKER novice | 31% | 3% | 0–20% |
| STRIKER average | 53% | 41% | 30–55% |
| STRIKER expert | 88% | 69% | 60–85% |
| TEMPEST average | 34% | 28% | 30–55% |
| average level at end | 42–56 (winners) | 37 | 35–50 |
| average evolutions | 3.7 | 3.3 | 2–4 |
| expert finale, median | ~42 s | 62 s | 40–120 s |
| one-shot deaths | 0 | 0 | 0 |

For the first time, STRIKER is inside every design band at all three skill
levels. `targets.json` now gates against the philosophy's exact bands.

Average-bot tension is 16–33% in most minutes from 3:00 to 13:00. Minutes 9
and 12 dip to 10% and 7%.

TEMPEST's early cliff is gone. Its deaths now spread from 3:00 to 8:00 instead
of bunching at 2:00–3:40, but it sits just under the band.

**Still open.**

- **Expert tension stays at 0–17%.** Expert deaths (28%) come in sudden bursts
  rather than slow pressure. That means either the expert bot dodges better
  than people do, or Act II needs authored spikes, such as encirclement waves.
  The next round should look at both.
- **TEMPEST is at 28%,** just under the band.
- **The pilot gate is `warnOnly`** until all five pilots are measured on
  32 seeds.

**Independent audit, round 4.**

Remaining pilots (average bot, 32 seeds):

| Pilot | Win rate | Notes |
|---|---|---|
| WARDEN | 38% | Tension under 15% in five minutes between 3 and 10 |
| REAPER | 47% | |
| ECHO | 34% | 25% on held-out seeds; deaths bunch at 3:15–3:32; finales up to 276 s plus one timeout |

Other findings:

- **Reproducibility:** confirmed. Seeds 25–28 replayed identically, including
  card picks.
- **Level and evolution bands only pass because early deaths pull the averages
  down.** Winners sit at a median level of 46–49 with 4.5–4.7 evolutions. The
  gate should measure winners.
- **`DMG_LATE` saturates `HIT_CAP` from about 10:30,** so every late hit costs
  the same 40% of hull.
- **The pilot gate checks almost nothing.** Win rate is `warnOnly`, so pilot
  runs can fail only on errors or one-shots.
- **Climax:** the screenshots show the finale can still be a formality for a
  strong build (26 s, no hits taken). Routine-boss banners overlap the
  Architect's phases.

Round 5 plan:

1. Authored encirclement waves in Acts II and III, so the threat is more hits
   rather than bigger ones.
2. Winners' level held to 40–45, and gated on winners.
3. ECHO's early cliff.
4. Restore a real pilot gate.

## Round 5: an event between bosses, not bigger numbers

**Problem.** Rounds 2–4 tuned numbers. Pressure in Act II still arrived as a
trickle, and the expert bot sat at 0–17% tension. Raising late damage only
pushed every hit to `HIT_CAP`.

**Change: encirclement waves** (`updateWave`).

- Waves start at 4:00 and come every 50–70 s while no boss is up. They stop
  once the finale nears.
- A dashed ring tightens around the pilot for 2.2 s as a warning. Then a ring
  of 12–30 melee bodies (grunt, runner, brute, splitter) spawns at 470 px. From
  6:00 one of them is an elite.
- Kill the whole ring within 22 s and you get "RING BROKEN": a powerup that
  skips the drop cooldown.

It's a question with a skill answer: burn a hole and break out, or get pinned.
It also adds a reward to chase in every minute between bosses.

Also in this round:

- `XP_LATE_K` goes from 0.075 to 0.095.
- The sim reports winners' median level and evolutions, and waves spawned and
  broken. The gate checks winners' level.

**Results** (VETERAN, STRIKER, 32 seeds: 1–16 and 25–40):

| | Round 4 | Round 5 | Target |
|---|---|---|---|
| novice win | 3% | 0% | 0–20% |
| average win | 41% | 38% | 30–55% |
| expert win | 69% | 66% | 60–85% |
| winners' median level (average / expert) | ~46–49 | 44 / 47 | 35–50 |
| winners' evolutions (average / expert) | ~4.7 | 3.7 / 4.8 | 2–4 |
| waves per run (broken), average bot | n/a | 2.4 (2.1) | |
| one-shot deaths | 0 | 0 | 0 |

Tension per minute (minutes 3–14):

```
average  r4: 16 20 27 17 17 19 10 20 22  7 20 33
average  r5: 16 24 21 28 21 33 26 29 27 23 22 25
expert   r4:  3  6  0  0 17  8  8  4  4  0  4  0
expert   r5:  6  6 10 10  7 11 15  8 17  9  8 33
```

For the first time, the average bot is under pressure in every minute from
3:00 to the end, with no dead zone. Expert tension roughly doubled but is still
under 15% in most minutes.

**Open.**

- Expert winners still finish 4.8 evolutions.
- Only about 2–3 waves fire per run, because bosses occupy much of Act II.
- The other four pilots haven't been re-measured this round (see the audit).

**Independent audit, round 5.**

- **Pilots on the shipped code, 32 seeds, average bot:** TEMPEST 22%, WARDEN
  34%, REAPER 50%, ECHO 13%. ECHO also had three Architect stalls.
- **The full-field guard changed three of 16 replayed runs.**
- **Waves didn't read as an event:**
  - At 470 px the ring sat past the edge of a 720 px-tall view.
  - The ring followed the pilot during the warning, so the warning couldn't
    be acted on.
  - The warning toast got queued behind other toasts.
  - Ring members looked like the rest of the crowd.
  - Outrunning a ring until it was recycled still paid out.

## Round 6: waves you can read, pilots in one band

**Wave fixes.**

- The ring radius is 42% of the view's shorter side, clamped to 230–380 px. At
  720p that's about 300 px.
- The centre is fixed when the warning starts.
- The warning clears the toast queue and shows at once.
- Ring members carry a yellow pip, the objective colour.
- A ring only pays out if you cut it down. Recycled members void the reward.
- If the field leaves room for less than half the ring, the wave is cancelled.
- Waves are cleared when the finale starts and return in Endless.
- Two tests cover this: reward on a broken ring, and no reward on a recycled one.

**Pilot parity.** ECHO damage goes from 9.5 to 11.5, and TEMPEST damage from
6.4 to 7.4.

**Results** (VETERAN, 32 seeds, 1–16 and 25–40):

| Average bot | Round 5 | Round 6 |
|---|---|---|
| STRIKER | 38% | 31% |
| TEMPEST | 22% | 31% |
| WARDEN | 34% | 28% |
| REAPER | 50% | 41% |
| ECHO | 13% | 34% |

The pilot spread narrowed from 37 points (13–50%) to 13 points (28–41%).

| STRIKER | Round 6 |
|---|---|
| novice | 6% |
| average | 31% |
| expert | 75% |

- Every skill level is inside its band, and the skill gap is wide: 6% → 31% → 75%.
- No one-shot deaths and no finale timeouts at expert.
- Average-bot tension stays at 15–45% through minutes 3–12 for every pilot,
  with occasional single-minute dips.

**Open.**

- WARDEN sits just under the band at 28%. The smaller ring made waves harder,
  so the overall average is now at the low edge (about 33%).
- Expert tension is still 0–13% in most minutes.
- Winners finish 4–5 evolutions, above the 2–4 target.
- Only 1.2–2.8 waves fire per run, because boss fights pause the wave clock.

## Round 7: a rhythm in the mid-game, evolutions you work toward

**Problems** (round 6 baseline, reproduced exactly on `main`):

- The wave clock paused for every boss fight. Bosses fill most of the
  mid-game, so only 1.9 rings fired per average run and 2.8 per expert run.
- Winners finished 4.7 evolutions (expert) and 3.8 (average), against a target
  of 2–4. Every completed recipe was guaranteed in the next draft, so a long
  run collected most of the ladder.
- Expert tension was 0–13% in most minutes.

**Changes.**

1. **One ring in every gap between bosses.** Every boss kill sets the wave timer
   to 35–50% of the gap to the next boss (`WAVE_GAP_LO`, `WAVE_GAP_HI`). A boss
   waits until a ring has resolved, so the two never stack. The mid-game now
   runs boss, breather, ring, breather, boss.
2. **Waves start at 3:00** (`WAVE_FROM` 240 → 180). Ring size still grows from
   12 at the start, so rings reach a given size a minute earlier than before.
3. **Evolution slots.** Your first evolution comes when you complete its
   recipe. Each one after that also needs a level: 22, 34, 46, then 58 and up
   (`evoSlotLevel(k) = 10 + 12k`). A completed recipe that is waiting shows
   `AT LV n` in the tracker, with a one-time toast. The draft itself is now the
   announcement, so no toast arrives after you've already seen the card.
4. **Burst guard.** The first gate run with changes 1–3 passed every band but
   flagged one one-shot death. A novice caught by a closing ring went from 70%
   hull to dead in 0.9 s: a shooter round, two swarm contacts and a bomber
   (seed 31). `HIT_CAP` limits one hit, not a burst. Now, once the hits in the
   last second (`BURST_WINDOW`) add up to 20% of hull (`BURST_LIMIT`), you get
   1 s of grace from hits and contact (`BURST_GRACE`). With the cap, no burst
   can take you from above 60% hull to zero: at most 20% plus one capped 40% hit.
5. **Diagnostics.** In the test client, the game keeps the last eight hits
   (`world().hitLog`) and the sim stores them as `lastHits` on every run. Any
   future one-shot can be traced the way seed 31 was. `waveStats` also counts
   warned and cancelled rings.

**Results** (VETERAN, STRIKER, seeds 1–16 and 25–40, `--max 1000`). Round 7 is
the final gate run (`node tools/sim/check.mjs --out tools/sim/out/gate7.json`).
The middle column has changes 1–3 only.

```
node tools/sim/run.mjs --seeds 1-16,25-40 --skills average,expert --max 1000 --out tools/sim/out/r7b.json   # the "1–3 only" column; run on the final code for round 7
```

| Average bot | Round 6 | 1–3 only | Round 7 |
|---|---|---|---|
| Win rate | 31% | 41% | 50% |
| Rings per run | 1.9 | 2.9 | 3.2 |
| Rings broken | 1.7 | 2.4 | 2.7 |
| Winners' evolutions | 3.8 | 3.5 | 3.3 |
| Tension, minutes 3–12 | 15–44% | 0–29% | 10–26% |
| One-shot deaths | 0 | 0 | 0 |

| Expert bot | Round 6 | 1–3 only | Round 7 |
|---|---|---|---|
| Win rate | 75% | 75% | 69% |
| Rings per run | 2.8 | 3.4 | 3.3 |
| Winners' evolutions | 4.7 | 3.3 | 3.4 |
| Tension, minutes 5–11 | 0–13% | 10–20% | 8–26% |

| Average bot, pilot | Round 6 | Round 7 |
|---|---|---|
| STRIKER | 31% | 50% |
| TEMPEST | 31% | 25% |
| WARDEN | 28% | 41% |
| REAPER | 41% | 47% |
| ECHO | 34% | 41% |

The novice bot wins 6%, the same as round 6. The gate passes with no one-shot
deaths.

- **Evolutions.** Winners now finish 3.3–3.4, inside the 2–4 target.
- **Rings.** The average bot now meets 3.2 rings a run, up from 1.9. The
  expert meets 3.3, up from 2.8.
- **Expert tension.** It is no longer flat. Every minute from 5 to 11 sits at
  8–26%, up from 0–13% with a dead minute at 7.
- **Average-bot tension.** Changes 1–3 alone left minute 10 dead (0%). With
  the burst guard, every minute from 3 to 12 is at 10–26%. Minute 9 at 10% is
  just under the 15% floor.
- **Win rates.** Average STRIKER went from 31% to 50%. The burst guard is a
  real buff: runs that used to die in a burst now survive at low hull. 50% is
  still inside the 30–55% band, but near its top. Expert win rate went from
  75% to 69%, so the gap between skill levels narrowed a little: 6% → 50% → 69%.

**Tried and reverted.** Cutting the boss-kill heal from 25% to 12% didn't
raise expert tension (7–14%, against 10–20% with changes 1–3 only). It pushed
average-bot deaths into the opening instead: 8 of 19 deaths came before 3:30.
The heal protects weaker players more than strong ones, so it stays.

**Audit** (independent read of the diff and the numbers):

- Endless never fired rings. The wave clock stopped at the 11:00 lockout
  even in Endless, contradicting round 6's "waves return in Endless". Fixed.
  Only Endless is affected, so the gate numbers stand.
- A boss killed before 3:00 schedules a ring that counts down only after
  3:00, so the first ring can come later than "soon after 3:00". This is
  timing, not a hang. It's left as is, because fixing it would change every
  seeded run.
- The "8 of 19" figure for the heal cut was first written as 9 of 19.
  Corrected.

**Open.**

- TEMPEST fell to 25%, the floor of its band, and the pilot spread widened from
  13 points to 25 (25–50%). TEMPEST is the first target for round 8.
- Average STRIKER at 50% is near the top of its band. If round 8 makes
  average runs any easier, it needs to give some of that back.
- Expert tension is up, but still below average-bot tension. The expert bot
  dodges far better than any person, so a real expert's tension is probably
  higher. Don't chase this number further with the bot alone.
