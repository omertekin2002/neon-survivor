# Neon Survivor: design philosophy and balance targets

This is the yardstick every balance change is measured against. Each claim in it
is checked by the headless playtest harness in `tools/sim/`, never by reading the
code and guessing.

## What went wrong

Every feature added over time was reasonable alone. Together they built a loop
with no brake: more power meant faster kills, faster kills meant more XP, more XP
meant more power. The baseline sims (`tools/sim`, round 0) show what that did:

- Bots of every skill level won 75–92% of runs. Even the novice bot, which picks
  cards at random, won three runs in four.
- From minute 4 to the end, the median bot never dropped below 100% hull in any
  minute. Nothing on the field could reach it.
- Runs ended at level 110–130 with every upgrade line maxed and all nine
  evolutions owned. The "build" was everything.
- The 12:00 finale, the run's one scripted climax, died about 2 seconds after
  it spawned.

A game you can't lose has no stakes, and a build that contains everything isn't
a choice. So the fix isn't more content. The game needs its brakes back.

## Pillars

1. **The run is a 12-minute story with a climax.** Act I (0–3 min) teaches and
   seeds a build. Act II (3–9 min) tests it against a rising crowd and the
   rotating bosses. Act III (9–12 min) is a siege, and the Architect at 12:00 is
   the final exam. Every act should feel different and dangerous.
2. **Pressure is constant, deaths are earned.** After the opening there should be
   no minute where a competent player is out of danger. Losing should come from
   a run of mistakes you can see coming, never from one hit. A single hit costs
   at most 40% of a reference hull that grows with the clock (`HIT_CAP`,
   `refHull`), so hull bought above it still buys extra hits.
3. **Power and threat climb together.** Your build should feel stronger every
   minute, and the field should keep up. Feeling powerful should come from what
   your build does, not from escaping the difficulty curve. The ratio of your
   damage to enemy hulls should stay roughly level from minute 3 on.
4. **A build is a set of choices.** A run ends around level 35–50, which is
   enough to finish two to four evolutions, not all nine. What you skip matters
   as much as what you take, and it's why the next run plays differently.
5. **Skill beats luck.** A practised player should win much more often than a
   new one, and the gap should come from movement, dodging and card choices,
   not from seeds.
6. **Reproducible or it didn't happen.** Every balance claim comes with a
   seeded sim command that anyone can rerun and get the same numbers.

## Target metrics (VETERAN)

| Metric | Target | Why |
|---|---|---|
| Win rate, novice bot | 0–20% | New players should mostly lose, but not instantly |
| Win rate, average bot | 30–55% | Winning is an achievement, not a formality |
| Win rate, expert bot | 60–85% | Mastery is rewarded, never guaranteed |
| Deaths before 3:00 (average) | under 25% of deaths | The opening is for learning |
| Tension, minutes 3–12 (average) | 15–60% every minute | Share of live runs that dip under 35% hull in that minute; 0 means a dead zone |
| Level at 12:00 | 35–50 | Room for a build, not for everything |
| Evolutions per run | 2–4 | Each one is a milestone to strive for |
| Finale (Architect) fight | 40–120 s | A climax, not a formality and not a slog |
| One-shot deaths (from over 60% hull within 1 s) | 0 | Fairness |
| Same seed, same result | always | Reproducibility |

The bots are an approximation of people, not a replacement. They are tuned to
miss what people miss: slower reactions, unread rounds and late dashes at lower
skill. When a metric moves, also look at a run in the browser.

## How to check a change

```
node tools/sim/run.mjs --seeds 1-12 --skills novice,average,expert --max 1000 --out tools/sim/out/x.json
node tools/sim/run.mjs --ref sim-baseline --seeds 1-12 --skills average --max 1000   # the pre-rebalance game
```

See `tools/sim/README.md` for the full set of options and `docs/design/balance-log.md`
for before/after numbers from each round.
