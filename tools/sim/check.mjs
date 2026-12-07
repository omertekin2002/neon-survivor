#!/usr/bin/env node
/* Balance gate. Plays the batch described in targets.json and fails if any
   metric falls outside its target band. Runs are seeded, so a failure here
   points at a balance change, not at luck.

   node tools/sim/check.mjs [--targets tools/sim/targets.json] [--workers 4] [--out file] */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAll } from './run.mjs';
import { summarize, formatSummary } from './metrics.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const targets = JSON.parse(fs.readFileSync(opt('targets', path.join(here, 'targets.json')), 'utf8'));

const failures = [];
const report = [];
for (const batch of targets.batches) {
  const range = s => String(s).split(',').flatMap(part => {
    const [lo, hi] = part.split('-').map(Number);
    return hi ? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) : [lo];
  });
  const args = { seeds: range(batch.seeds), pilots: batch.pilots, diffs: batch.diffs, skills: batch.skills,
                 max: batch.max, endless: false, workers: Number(opt('workers', 4)), samples: false, quiet: true, ref: null };
  const results = await runAll(args);
  const summary = summarize(results);
  console.log(formatSummary(summary));
  const errors = results.filter(r => r.outcome === 'error' || (r.errors && r.errors.length));
  if (errors.length) failures.push(`${errors.length} run(s) errored or logged page errors`);

  // A one-shot is a death from above 60% hull inside one second.
  for (const r of results) {
    if (r.outcome === 'death' && r.oneShot) failures.push(`one-shot death: ${r.pilot}/${r.skill} seed ${r.seed} at ${Math.round(r.deathTime)}s (${r.cause})`);
  }

  for (const [group, s] of Object.entries(summary)) {
    const skill = group.split('/')[2];
    const t = batch.targets[skill];
    if (!t) continue;
    const check = (name, value, [lo, hi]) => {
      const ok = value != null && value >= lo && value <= hi;
      report.push(`${ok ? 'ok  ' : t.warnOnly ? 'WARN' : 'FAIL'} ${group} ${name} = ${value == null ? 'n/a' : +value.toFixed(3)} (target ${lo}..${hi})`);
      if (!ok && t.warnOnly) report.push(`     (warn only: ${t._why || 'known miss'})`);
      else if (!ok) failures.push(`${group} ${name} = ${value} outside ${lo}..${hi}`);
    };
    if (t.winRate) check('winRate', s.winRate, t.winRate);
    if (t.meanLevel) check('meanLevel', s.meanLevel, t.meanLevel);
    if (t.meanEvolutions) check('meanEvolutions', s.meanEvolutions, t.meanEvolutions);
    if (t.winnerLevelMedian) check('winnerLevelMedian', s.winnerLevelMedian, t.winnerLevelMedian);
    if (t.winnerEvolutions) check('winnerEvolutions', s.winnerEvolutions, t.winnerEvolutions);
    if (t.medianFinaleSeconds && s.finaleSeconds.length) {
      const f = s.finaleSeconds[Math.floor(s.finaleSeconds.length / 2)];
      check('medianFinaleSeconds', f, t.medianFinaleSeconds);
    }
    if (t.earlyDeathShare) {
      const early = s.deathTimes.filter(x => x < 180).length / Math.max(1, s.deathTimes.length);
      check('earlyDeathShare', early, t.earlyDeathShare);
    }
  }
}
console.log('\n' + report.join('\n'));
const out = opt('out', null);
if (out) fs.writeFileSync(out, JSON.stringify({ report, failures }, null, 1));
if (failures.length) {
  console.error('\nBalance check failed:\n- ' + failures.join('\n- '));
  process.exit(1);
}
console.log('\nBalance check passed.');
