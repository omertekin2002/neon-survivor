/* Skill presets and the metrics every balance change is judged by.
   See docs/design/philosophy.md for what the targets mean and why. */

export const SKILLS = {
  // A player in their first few runs: slow to read the screen, rarely dashes,
  // ignores most incoming fire and takes cards at random.
  novice:  { reactEvery: 15, sight: 260, bulletSense: 0.35, dashSkill: 0.25, jitter: 0.45, greed: 0.6, ultSkill: 0.5, objective: 0.3, policy: 'casual' },
  // A player who has learned the systems: dodges most rounds, dashes out of trouble,
  // reads the card previews.
  average: { reactEvery: 10, sight: 340, bulletSense: 0.65, dashSkill: 0.6, jitter: 0.22, greed: 0.8, ultSkill: 0.9, objective: 0.7, policy: 'greedy' },
  // A practised player: fast reflexes, reads nearly every round, dashes on cue.
  // Reads nearly every round and goes for every node. (The 'planner' draft, which
  // chases evolutions, lost more runs than greedy drafting: see balance-log round 3.)
  expert:  { reactEvery: 6, sight: 380, bulletSense: 0.92, dashSkill: 0.8, jitter: 0.08, greed: 0.8, ultSkill: 1.0, objective: 1.0, policy: 'greedy' },
};

const q = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
};
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;

export function summarize(results) {
  const groups = {};
  for (const r of results) {
    const k = `${r.diff}/${r.pilot}/${r.skill}`;
    (groups[k] = groups[k] || []).push(r);
  }
  const out = {};
  for (const [k, rs] of Object.entries(groups)) {
    const ok = rs.filter(r => r.outcome !== 'error');
    const wins = ok.filter(r => r.outcome === 'win');
    const deaths = ok.filter(r => r.outcome === 'death');
    const survival = ok.map(r => r.deathTime ?? r.endTime);
    // Tension: in each minute, the share of runs still alive that dipped under 35% hull.
    const minutes = Math.max(0, ...ok.map(r => (r.hpByMinute || []).length));
    const tension = [], medMinHp = [], alive = [];
    for (let m = 0; m < minutes; m++) {
      const live = ok.filter(r => r.hpByMinute && r.hpByMinute[m]);
      alive.push(live.length);
      tension.push(live.length ? +(live.filter(r => r.hpByMinute[m].minHp < 0.35).length / live.length).toFixed(2) : null);
      medMinHp.push(live.length ? +q(live.map(r => r.hpByMinute[m].minHp), 0.5).toFixed(2) : null);
    }
    const causes = {};
    for (const r of deaths) causes[r.cause || '?'] = (causes[r.cause || '?'] || 0) + 1;
    const pickCount = {};
    for (const r of ok) for (const p of r.picks || []) pickCount[p.id] = (pickCount[p.id] || 0) + 1;
    out[k] = {
      n: ok.length, errors: rs.length - ok.length,
      winRate: +(wins.length / (ok.length || 1)).toFixed(3),
      deathRate: +(deaths.length / (ok.length || 1)).toFixed(3),
      survivalP25: q(survival, 0.25), survivalMedian: q(survival, 0.5), survivalP75: q(survival, 0.75),
      deathTimes: deaths.map(r => Math.round(r.deathTime)).sort((a, b) => a - b),
      meanLevel: mean(ok.map(r => r.level)),
      meanBossKills: mean(ok.map(r => r.bossKills)),
      meanLowHpShare: mean(ok.map(r => r.lowHpSeconds / Math.max(1, r.endTime))),
      tensionByMinute: tension, medianMinHpByMinute: medMinHp, aliveByMinute: alive,
      causes,
      topPicks: Object.entries(pickCount).sort((a, b) => b[1] - a[1]).slice(0, 8),
      meanEndDps: mean(ok.map(r => r.dps)),
      // seconds from the 12:00 finale spawn to the Architect's death, for wins
      finaleSeconds: wins.map(r => Math.round(r.winTime - 720)).sort((a, b) => a - b),
      meanEvolutions: mean(ok.map(r => (r.evolved || []).length)),
      oneShots: ok.filter(r => r.oneShot).length,
      // the build a winner actually finished with (deaths drag plain means down)
      winnerLevelMedian: q(wins.map(r => r.level), 0.5),
      winnerEvolutions: mean(wins.map(r => (r.evolved || []).length)),
      wavesPerRun: mean(ok.map(r => (r.waves && r.waves.spawned) || 0)),
      wavesBroken: mean(ok.map(r => (r.waves && r.waves.broken) || 0)),
      wavesCancelled: mean(ok.map(r => (r.waves && r.waves.cancelled) || 0)),
    };
  }
  return out;
}

const fmtT = s => s == null ? '  -  ' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

export function formatSummary(summary) {
  const lines = [];
  for (const [k, s] of Object.entries(summary)) {
    lines.push(`\n== ${k}  (n=${s.n}${s.errors ? ', errors=' + s.errors : ''})`);
    lines.push(`  win ${(s.winRate * 100).toFixed(0)}%  death ${(s.deathRate * 100).toFixed(0)}%  survival p25/med/p75 ${fmtT(s.survivalP25)} / ${fmtT(s.survivalMedian)} / ${fmtT(s.survivalP75)}`);
    lines.push(`  mean level ${s.meanLevel?.toFixed(1)}  bosses ${s.meanBossKills?.toFixed(1)}  time under 35% hull ${(s.meanLowHpShare * 100).toFixed(1)}%  end DPS ${Math.round(s.meanEndDps || 0)}`);
    lines.push(`  tension/min  ${s.tensionByMinute.map(v => v == null ? ' - ' : String(Math.round(v * 100)).padStart(3)).join(' ')}`);
    lines.push(`  med minHP    ${s.medianMinHpByMinute.map(v => v == null ? ' - ' : String(Math.round(v * 100)).padStart(3)).join(' ')}`);
    lines.push(`  alive        ${s.aliveByMinute.map(v => String(v).padStart(3)).join(' ')}`);
    lines.push(`  winners: median level ${s.winnerLevelMedian ?? '-'}, evolutions ${s.winnerEvolutions?.toFixed(1) ?? '-'}  waves ${s.wavesPerRun?.toFixed(1)} (broken ${s.wavesBroken?.toFixed(1)}, cancelled ${s.wavesCancelled?.toFixed(1)})`);
    lines.push(`  one-shot deaths ${s.oneShots}  evolutions ${s.meanEvolutions?.toFixed(1)}  finale fight (s) ${s.finaleSeconds.join(' ') || '-'}`);
    lines.push(`  deaths at    ${s.deathTimes.map(fmtT).join(' ') || '-'}`);
    lines.push(`  causes       ${Object.entries(s.causes).map(([c, n]) => c + '×' + n).join(', ') || '-'}`);
    lines.push(`  top picks    ${s.topPicks.map(([id, n]) => id + ':' + n).join(' ')}`);
  }
  return lines.join('\n');
}
