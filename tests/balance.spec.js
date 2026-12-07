// @ts-check
import { test, expect, snapshot, startRun } from './fixtures.js';

/* Rules from docs/design/philosophy.md that a balance pass must never break by
   accident. The tuning numbers themselves are checked by `npm run sim:check`. */

test('no single hit takes more than 40% of the reference hull', async ({ page }) => {
  await startRun(page, { seed: 3 });
  // STRIKER: 110 hull, no armour, no shield. At 0:00 the reference hull is 110.
  await page.evaluate(() => window.__neon_test.hitPlayer(1e6));
  const snap = await snapshot(page);
  expect(snap.mode).toBe('playing');
  expect(snap.player.hp).toBeCloseTo(110 - 44, 1);
});

test('hull bought above the reference hull buys extra hits', async ({ page }) => {
  await startRun(page, { seed: 3 });
  await page.evaluate(() => window.__neon_test.upgrade('maxhp', 8));   // 110 + 208 = 318 hull
  const hits = await page.evaluate(() => {
    const t = window.__neon_test;
    let n = 0;
    while (t.world().state === 'playing' && n < 50) {
      t.player().invT = 0;
      t.hitPlayer(1e6);
      n++;
    }
    return n;
  });
  // 318 / 44 per capped hit -> the eighth hit is lethal; without the upgrade it was the third
  expect(hits).toBe(8);
});

test('armour still reduces a capped hit', async ({ page }) => {
  await startRun(page, { seed: 3 });
  await page.evaluate(() => window.__neon_test.upgrade('armor', 5));
  const armor = await page.evaluate(() => window.__neon_test.player().armor);
  await page.evaluate(() => window.__neon_test.hitPlayer(1e6));
  const snap = await snapshot(page);
  expect(snap.player.hp).toBeCloseTo(110 - 44 * (1 - armor), 1);
});

test('the Architect takes rising damage once its meltdown starts, so the finale always ends', async ({ page }) => {
  await startRun(page, { seed: 3 });
  const dealt = await page.evaluate(() => {
    const t = window.__neon_test;
    const b = t.boss('architect');
    b.phaseGate = 0; b.phases = [];
    const hit = age => { b.ageT = age; const before = b.hp; t.hitEnemy(b, 100); return before - b.hp; };
    return { early: hit(10), onset: hit(100), late: hit(160) };
  });
  expect(dealt.onset).toBeCloseTo(dealt.early, 3);
  expect(dealt.late).toBeCloseTo(dealt.early * 3, 3);
});

test('an encirclement wave warns, then rings the pilot, and breaking it pays a powerup', async ({ page }) => {
  await startRun(page, { seed: 5 });
  const r = await page.evaluate(() => {
    const t = window.__neon_test;
    t.setElapsed(240); t.setSpawnClock(240);
    // keep the field thin so the ring has room and is still standing when checked
    for (const e of t.enemies()) e.dead = true;
    let warned = false, ring = 0;
    for (let i = 0; i < 900 && !ring; i++) {
      t.setHealth(Infinity);
      window.advanceTime(100);
      const w = t.world();
      if (w.state === 'levelup') t.pick(0);
      if (w.boss) { w.boss.phaseGate = 0; t.hitEnemy(w.boss, 1e12); }
      if (!w.wave || w.wave.state === 'warn') t.enemies().length = 0;
      if (w.wave && w.wave.state === 'warn') warned = true;
      if (w.wave && w.wave.state === 'live') ring = w.wave.members.length;
    }
    const w = t.world();
    const before = w.pickups.length, members = w.wave.members;
    for (const e of members) if (!e.dead) t.hitEnemy(e, 1e12);
    window.advanceTime(100);
    return { warned, ring, broken: t.world().waveStats.broken, pickupsAdded: t.world().pickups.length - before };
  });
  expect(r.warned).toBe(true);
  expect(r.ring).toBeGreaterThanOrEqual(12);
  expect(r.broken).toBe(1);
  expect(r.pickupsAdded).toBeGreaterThanOrEqual(1);
});

test('a ring that is outrun until it is recycled pays nothing', async ({ page }) => {
  await startRun(page, { seed: 5 });
  const r = await page.evaluate(() => {
    const t = window.__neon_test;
    t.setElapsed(240); t.setSpawnClock(240);
    for (let i = 0; i < 900; i++) {
      t.setHealth(Infinity);
      window.advanceTime(100);
      const w = t.world();
      if (w.state === 'levelup') t.pick(0);
      if (w.boss) { w.boss.phaseGate = 0; t.hitEnemy(w.boss, 1e12); }
      if (!w.wave || w.wave.state === 'warn') t.enemies().length = 0;
      if (w.wave && w.wave.state === 'live') break;
    }
    const members = t.world().wave.members;
    for (const e of members) { e.dead = true; e.recycled = true; }
    window.advanceTime(100);
    return { wave: t.world().wave, broken: t.world().waveStats.broken };
  });
  expect(r.wave).toBe(null);
  expect(r.broken).toBe(0);
});

test('after the first, each evolution also waits for its level: 22, 34, 46', async ({ page }) => {
  await startRun(page, { seed: 3 });
  const r = await page.evaluate(() => {
    const t = window.__neon_test;
    const evoIds = () => t.offers().filter(o => o.u.evo).map(o => o.u.id);
    t.upgrade('blades', 4);
    const first = evoIds();                       // level 1, first slot is open
    t.upgrade('evo_bladestorm', 1);
    t.upgrade('chain', 3);
    const lockedAt21 = (t.player().level = 21, evoIds());
    const openAt22 = (t.player().level = 22, evoIds());
    return { first, lockedAt21, openAt22 };
  });
  expect(r.first).toContain('evo_bladestorm');
  expect(r.lockedAt21).not.toContain('evo_stormcall');
  expect(r.openAt22).toContain('evo_stormcall');
});

test('every boss kill schedules the next ring inside the gap before the next boss', async ({ page }) => {
  await startRun(page, { seed: 5 });
  const r = await page.evaluate(() => {
    const t = window.__neon_test;
    t.setElapsed(300); t.setSpawnClock(300);
    const b = t.boss();
    b.phaseGate = 0; b.phases = []; t.hitEnemy(b, 1e12);
    const w = t.world();
    return { kills: w.bossKills, timer: w.waveTimer, gap: w.nextBossTime - w.elapsed };
  });
  expect(r.kills).toBe(1);
  expect(r.gap).toBeGreaterThan(50);
  expect(r.timer).toBeGreaterThanOrEqual(0.35 * r.gap - 1e-6);
  expect(r.timer).toBeLessThanOrEqual(0.5 * r.gap + 1e-6);
});

test('hits that add up to a fifth of the hull within a second buy a grace window', async ({ page }) => {
  await startRun(page, { seed: 3 });
  const r = await page.evaluate(() => {
    const t = window.__neon_test;
    t.hitPlayer(10);                              // 9% of 110: an ordinary hit
    const small = t.player().invT;
    window.advanceTime(100);
    t.hitPlayer(15);                              // 25 in under a second: past 22, a burst
    const burst = t.player().invT;
    return { small, burst };
  });
  expect(r.small).toBeCloseTo(0.55, 5);
  expect(r.burst).toBeGreaterThanOrEqual(1.0);
});

test('Endless keeps the rings coming after the finale', async ({ page }) => {
  await startRun(page, { seed: 5 });
  const warned = await page.evaluate(() => {
    const t = window.__neon_test;
    // win the run: destroy the Architect, then continue into Endless
    t.setElapsed(725); t.setSpawnClock(725);
    window.advanceTime(100);                      // the finale spawns the Architect
    const arch = t.world().boss;
    arch.phaseGate = 0; arch.phases = []; t.hitEnemy(arch, 1e12);
    for (let i = 0; i < 100 && t.world().state !== 'gameover'; i++) window.advanceTime(100);
    if (t.continueRun() !== 'playing') return 'no endless';
    t.setElapsed(800); t.setSpawnClock(800);
    for (let i = 0; i < 900; i++) {
      t.setHealth(Infinity);
      window.advanceTime(100);
      const w = t.world();
      if (w.state === 'levelup') t.pick(0);
      if (w.boss && !w.boss.isFinal) { w.boss.phaseGate = 0; w.boss.phases = []; t.hitEnemy(w.boss, 1e12); }
      if (w.waveStats.warned > 0) return true;
    }
    return false;
  });
  expect(warned).toBe(true);
});
