#!/usr/bin/env node
/* Headless playtest runner.

   Boots the real index.html in Chromium in the deterministic test client, puts
   an autopilot (tools/sim/bot.mjs) in the pilot's seat, and plays seeded runs
   end to end. Same seed + same config = the same run, bit for bit.

   Usage:
     node tools/sim/run.mjs [--seeds 1-24] [--pilots striker,tempest] [--diffs veteran]
                            [--skills novice,average,expert] [--max 900] [--endless]
                            [--workers 4] [--out tools/sim/out/name.json] [--samples] [--ref <git-ref>]

   --ref plays index.html as it is at a git ref instead of the working tree, so
   any earlier balance state can be replayed (e.g. --ref sim-baseline).

   Prints a summary table and writes every run record to --out (JSON). */
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installBot, chooseCard } from './bot.mjs';
import { SKILLS, summarize, formatSummary } from './metrics.mjs';

// The repo's own @playwright/test when installed (CI), else a global playwright.
const require_ = createRequire(import.meta.url);
const { chromium } = (() => { try { return require_('@playwright/test'); } catch (e) { return require_('playwright'); } })();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function parseArgs(argv) {
  const a = { seeds: '1-12', pilots: 'striker', diffs: 'veteran', skills: 'average', max: 900,
              endless: false, workers: 4, out: null, samples: false, quiet: false, ref: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (k === 'endless' || k === 'samples' || k === 'quiet') a[k] = true;
    else a[k] = argv[++i];
  }
  const range = s => s.split(',').flatMap(part => {
    const [lo, hi] = part.split('-').map(Number);
    return hi ? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) : [lo];
  });
  return { ...a, seeds: range(String(a.seeds)), pilots: String(a.pilots).split(','),
           diffs: String(a.diffs).split(','), skills: String(a.skills).split(','),
           max: Number(a.max), workers: Number(a.workers) };
}

function serve(ref) {
  const pinned = ref ? execFileSync('git', ['show', `${ref}:index.html`], { cwd: ROOT, maxBuffer: 64 << 20 }) : null;
  const types = { '.html': 'text/html', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.js': 'text/javascript' };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    if (pinned && rel === 'index.html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(pinned); return; }
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function newPage(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.addInitScript(() => { window.__vt_pending = true; try { localStorage.clear(); } catch (e) {} });
  page.on('pageerror', e => { page.__errors = (page.__errors || []).concat(String(e.message)); });
  await page.goto(base + '/index.html');
  await page.waitForFunction(() => !!window.__neon_test);
  return page;
}

export async function playRun(page, job, opts) {
  // a skill can carry overrides for experiments: "expert:sight=340:greed=0.8"
  const [skillName, ...mods] = job.skill.split(':');
  if (!SKILLS[skillName]) throw new Error('unknown skill ' + job.skill);
  const skill = { ...SKILLS[skillName] };
  for (const m of mods) { const [k, v] = m.split('='); skill[k] = isNaN(Number(v)) ? v : Number(v); }
  const cfg = { ...skill, seed: job.seed, orbitDir: job.seed % 2 ? 1 : -1 };
  const cardRng = mulberry(job.seed * 7919 + 17);
  await page.evaluate(({ seed, pilot, diff }) => {
    window.__neon_test.seed(seed);
    window.__neon_test.play(pilot, diff);
  }, { seed: job.seed, pilot: job.pilot, diff: job.diff });
  await page.evaluate(`(${installBot.toString()})(${JSON.stringify(cfg)})`);

  const picks = [];
  let winTime = null, outcome = 'timeout', guard = 0;
  while (guard++ < 100000) {
    const st = await page.evaluate(() => { const w = window.__neon_test.world(); return { state: w.state, t: w.elapsed, won: w.wonRun }; });
    if (st.state === 'levelup') {
      const idx = await page.evaluate(`(${chooseCard.toString()})(${JSON.stringify(skill.policy)}, ${cardRng()})`);
      const chosen = await page.evaluate(i => { const p = window.__neon_test.picks()[i]; window.__neon_test.pick(i); return p; }, idx);
      picks.push({ t: Math.round(st.t), id: chosen && chosen.id, stacks: chosen && chosen.stacks });
      continue;
    }
    if (st.state === 'gameover') {
      if (st.won && winTime === null) {
        winTime = st.t;
        outcome = 'win';
        if (opts.endless && st.t < opts.max) { await page.evaluate(() => window.__neon_test.continueRun()); continue; }
      } else if (!st.won) outcome = winTime !== null ? 'win' : 'death';
      break;
    }
    if (st.state !== 'playing') throw new Error('unexpected state ' + st.state);
    if (st.t >= opts.max) break;
    await page.evaluate(() => window.advanceTime(2000));
  }
  const res = await page.evaluate(() => {
    const w = window.__neon_test.world(), p = w.player, L = window.__simLog;
    return {
      elapsed: w.elapsed, died: w.state === 'gameover' && !w.wonRun, cause: w.deathCause,
      level: p.level, kills: w.killCount, bossKills: w.bossKills, finalSpawned: w.finalSpawned,
      hpFrac: p.health / p.maxHealth, maxHp: p.maxHealth, up: p.up, evolved: Object.keys(p.evolved),
      dps: window.__neon_test.estimate().dps,
      damageTaken: L.damageTaken, hits: L.hits, dashes: L.dashes, ults: L.ults,
      pickups: L.pickups, bossSeconds: L.bossSeconds, waves: w.waveStats,
      lowHpSeconds: L.lowHpSeconds, critSeconds: L.critSeconds, minHpFrac: L.minHpFrac,
      samples: L.samples, lastHits: w.hitLog || [],
    };
  });
  const rec = { ...job, outcome, winTime, deathTime: res.died ? res.elapsed : null, endTime: res.elapsed,
                ...res, picks, errors: page.__errors || [] };
  // A one-shot: dead within about a second of being above 60% hull.
  const last = res.samples[res.samples.length - 1];
  rec.oneShot = !!(res.died && last && last.hp > 0.6 && res.elapsed - last.t <= 1.5);
  if (!opts.samples) delete rec.samples;
  else rec.samples = res.samples;
  // keep a light curve even without full samples
  rec.curve = res.samples.filter(s => s.t % 30 === 0).map(s => ({ t: s.t, hp: s.hp, lvl: s.lvl, alive: s.alive, dps: s.dps, dmg: s.dmg }));
  rec.hpByMinute = minuteStats(res.samples);
  return rec;
}

function minuteStats(samples) {
  const out = [];
  for (const s of samples) {
    const m = Math.floor((s.t - 1) / 60);
    if (m < 0) continue;
    out[m] = out[m] || { min: 1, dmg: 0, n: 0 };
    out[m].min = Math.min(out[m].min, s.minHp);
    out[m].dmg += s.dmg; out[m].n++;
  }
  return out.map(o => o && { minHp: +o.min.toFixed(3), dmg: Math.round(o.dmg) });
}

export async function runAll(args) {
  const server = await serve(args.ref);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const jobs = [];
  for (const diff of args.diffs) for (const pilot of args.pilots) for (const skill of args.skills)
    for (const seed of args.seeds) jobs.push({ seed, pilot, diff, skill });
  const results = [];
  let next = 0, done = 0;
  const t0 = Date.now();
  async function worker() {
    let page = await newPage(browser, base);
    while (next < jobs.length) {
      const job = jobs[next++];
      try {
        results.push(await playRun(page, job, args));
      } catch (e) {
        results.push({ ...job, outcome: 'error', error: String(e && e.stack || e) });
        await page.close().catch(() => {});
        page = await newPage(browser, base);
      }
      done++;
      if (!args.quiet) {
        const r = results[results.length - 1];
        process.stderr.write(`[${done}/${jobs.length}] ${job.pilot}/${job.diff}/${job.skill} seed ${job.seed}: ${r.outcome}` +
          ` @ ${r.endTime != null ? r.endTime.toFixed(0) : '?'}s lvl ${r.level ?? '?'} ${r.cause && r.outcome === 'death' ? '(' + r.cause + ')' : ''}` +
          ` ${((Date.now() - t0) / 1000).toFixed(0)}s\n`);
      }
    }
    await page.close();
  }
  await Promise.all(Array.from({ length: Math.min(args.workers, jobs.length) }, worker));
  await browser.close();
  server.close();
  results.sort((a, b) => (a.diff + a.pilot + a.skill).localeCompare(b.diff + b.pilot + b.skill) || a.seed - b.seed);
  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = parseArgs(process.argv.slice(2));
  const results = await runAll(args);
  const summary = summarize(results);
  console.log(formatSummary(summary));
  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify({ args, summary, results }, null, 1));
    console.log('wrote ' + args.out);
  }
}
