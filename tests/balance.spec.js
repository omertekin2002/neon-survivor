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
