/* In-page autopilot for automated playtests.

   `installBot(cfg)` is serialised into the page by tools/sim/run.mjs and runs
   inside the deterministic test client. It only reads the world and emits the
   same inputs a player can: a movement vector, a dash press and an Overload
   press. It never touches game state directly, so whatever it survives a human
   with the same reflexes could survive too.

   Skill is modelled as perception and reflexes, not as cheating:
   - reactEvery : ticks between decisions (60 Hz). A human re-reads the screen
                  roughly every 100-250 ms.
   - sight      : how far threats are noticed (px).
   - bulletSense: how well incoming rounds are read (0 = ignored, 1 = perfect).
   - dashSkill  : probability an emergency dash is actually pressed in time.
   - jitter     : steering noise (radians).
   - greed      : how hard it drifts toward gems and pickups when safe.

   Telemetry is written to window.__simLog once per simulated second. */
export function installBot(cfg) {
  const T = window.__neon_test;
  const W = () => T.world();
  // The bot has its own RNG so the run stays reproducible and never advances
  // the game's simulation stream.
  let rs = (cfg.seed ^ 0x9e3779b9) >>> 0;
  const rnd = () => {
    rs |= 0; rs = (rs + 0x6d2b79f5) | 0;
    let t = Math.imul(rs ^ (rs >>> 15), 1 | rs);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const log = window.__simLog = {
    samples: [], events: [], damageTaken: 0, hits: 0, dashes: 0, ults: 0,
    lowHpSeconds: 0, critSeconds: 0, minHpFrac: 1, pickups: {}, bossSeconds: 0,
  };
  const seenPickups = new WeakSet();
  let nearPickups = [];
  let tick = 0, held = { x: 0, y: 0, dash: false, ult: false };
  let lastHp = null, secAcc = 0, secMinHp = 1, secDmg = 0, lastLevel = 1;
  let wanderAng = rnd() * Math.PI * 2;

  /* Movement is a short-horizon planner, the way a player reads the screen: try
     sixteen headings (and standing still), project where the pilot and every
     visible threat will be a moment from now, and take the heading with the
     lowest danger, nudged toward loot when it is safe. An earlier force-field
     version summed a push from every visible body, which let distant crowds
     shove the pilot into near ones and made a wider view play worse. */
  let prevX = 0, prevY = 0;
  // Each enemy round is read or missed once, for its whole flight: a player who
  // misses a round keeps missing it. Pooled rounds are re-rolled when reused.
  const readMemo = new WeakMap();
  const reads = b => {
    const m = readMemo.get(b);
    if (m && m.life <= b.life) { m.life = b.life; return m.seen; }
    const seen = rnd() < cfg.bulletSense;
    readMemo.set(b, { life: b.life, seen });
    return seen;
  };
  // Whether this pilot goes for a given OVERCHARGE node, decided once per node.
  let nodeRef = null, nodeWanted = false;
  const DIRS = [];
  for (let k = 0; k < 16; k++) DIRS.push([Math.cos(k * Math.PI / 8), Math.sin(k * Math.PI / 8)]);
  DIRS.push([0, 0]);

  function decide() {
    const w = W(), p = w.player;
    const px = p.x, py = p.y, pr = p.radius;
    const hpFrac = p.health / p.maxHealth;
    const sight2 = cfg.sight * cfg.sight;
    const spd = p.speed;

    // ---- what the pilot perceives this decision ----
    const foes = [];
    let nearCount = 0;
    for (const e of w.enemies) {
      if (e.dead) continue;
      const dx = e.x - px, dy = e.y - py;
      if (dx * dx + dy * dy > sight2) continue;
      nearCount++;
      const wgt = (e.boss ? 3 : e.elite ? 1.6 : 1) * Math.sqrt((e.dmg || 8) / 10);
      const blast = (e.elite && e.eliteMod && e.eliteMod.key === 'volatile') ? 135 : e.bomber ? (e.fuse >= 0 ? 110 : 95) : 0;
      let lane = null;
      if ((e.lancer && (e.chargeState === 'wind' || e.chargeState === 'run'))
          || (e.boss && (e.chargeState === 'telegraph' || e.chargeState === 'dash'))) {
        const ang = e.lancer ? e.aimAng : Math.atan2(e.chargeDirY, e.chargeDirX);
        lane = { ux: Math.cos(ang), uy: Math.sin(ang), width: e.radius + pr + 26, len: e.boss ? 900 : 700 };
      }
      const tele = e.telegraph && rnd() < 0.5 + cfg.bulletSense * 0.5 ? e.telegraph : null;
      foes.push({ x: e.x, y: e.y, vx: e._vx || 0, vy: e._vy || 0, r: e.radius, wgt,
                  blast: blast && rnd() < 0.4 + cfg.bulletSense * 0.6 ? blast : 0, lane, ex: e.x, ey: e.y, tele });
    }
    const shots = [];
    if (cfg.bulletSense > 0) {
      for (const b of w.ebullets) {
        if (!b.active) continue;
        const dx = b.x - px, dy = b.y - py;
        if (dx * dx + dy * dy > sight2) continue;
        if (!reads(b)) continue;                        // not every round is read
        shots.push(b);
      }
    }
    const walls = w.pylons.filter(y => Math.hypot(y.x - px, y.y - py) < cfg.sight + y.r);
    const pools = w.hazards.filter(h => !h.dead && Math.hypot(h.x - px, h.y - py) < cfg.sight + h.r);

    // ---- what it wants ----
    let target = null, tBest = Infinity;
    for (const pk of w.pickups) {
      if (pk.dead) continue;
      const d = Math.hypot(pk.x - px, pk.y - py);
      const val = pk.kind === 'heal' ? (hpFrac < 0.6 ? 0.3 : 3) : 1;
      if (d * val < tBest && d < 900) { tBest = d * val; target = pk; }
    }
    if (!target && cfg.greed > 0) {
      for (const g of w.gems) {
        if (!g.active || g.magnetized) continue;
        const d = Math.hypot(g.x - px, g.y - py);
        const sc = d / Math.sqrt(g.value);
        if (sc < tBest && d < 700) { tBest = sc; target = g; }
      }
    }
    if (!target) {
      for (const c of w.crates) {
        if (c.dead) continue;
        const d = Math.hypot(c.x - px, c.y - py);
        if (d < tBest && d < 900) { tBest = d; target = c; }
      }
    }
    // OVERCHARGE node: shown on the HUD from anywhere, so it is fair game. Go and
    // hold the ring when healthy enough; inside it, stay near the middle.
    if (w.node !== nodeRef) { nodeRef = w.node; nodeWanted = !!w.node && rnd() < cfg.objective; }
    let nodeGoal = null;
    if (w.node && nodeWanted && (hpFrac > 0.4 || w.node.held)) {
      const d = Math.hypot(w.node.x - px, w.node.y - py);
      if (d > w.node.r * 0.45) nodeGoal = w.node;
      else if (!target || target.kind !== 'heal') target = null;
    }
    if (nodeGoal && !(target && target.kind === 'heal' && hpFrac < 0.5)) target = nodeGoal;
    let gx, gy;
    if (target) { gx = target.x - px; gy = target.y - py; }
    else {
      wanderAng += (rnd() - 0.5) * 0.4;
      gx = Math.cos(wanderAng) * 200 + (w.worldW / 2 - px) * 0.15;
      gy = Math.sin(wanderAng) * 200 + (w.worldH / 2 - py) * 0.15;
    }
    const gl = Math.hypot(gx, gy) || 1; gx /= gl; gy /= gl;

    // ---- danger at a point, `h` seconds from now ----
    function danger(qx, qy, h) {
      let c = 0;
      const m = 70;
      if (qx < m) c += (m - qx) / m * 6;
      if (qy < m) c += (m - qy) / m * 6;
      if (qx > w.worldW - m) c += (qx - (w.worldW - m)) / m * 6;
      if (qy > w.worldH - m) c += (qy - (w.worldH - m)) / m * 6;
      for (const f of foes) {
        const ex = f.x + f.vx * h, ey = f.y + f.vy * h;
        const dx = qx - ex, dy = qy - ey;
        const d = Math.sqrt(dx * dx + dy * dy);
        const gap = d - f.r - pr;
        if (gap < 6) c += f.wgt * (25 + (6 - gap) * 0.4);
        else c += f.wgt * 300 / (gap * gap + 300);
        if (f.blast && d < f.blast) c += 8 * f.wgt;
        if (f.lane) {
          const rx = qx - f.ex, ry = qy - f.ey;
          const proj = rx * f.lane.ux + ry * f.lane.uy;
          const perp = Math.abs(rx * -f.lane.uy + ry * f.lane.ux);
          if (proj > -30 && proj < f.lane.len && perp < f.lane.width) c += 30;
        }
        if (f.tele && f.tele.timer < h + 0.5) {
          if (Math.hypot(qx - f.tele.x, qy - f.tele.y) < f.tele.r + pr + 8) c += 40;
        }
      }
      for (const b of shots) {
        const bx = b.x + b.vx * h, by = b.y + b.vy * h;
        const d = Math.hypot(qx - bx, qy - by) - b.radius - pr;
        if (d < 6) c += 22;
        else if (d < 40) c += 22 * (1 - d / 40) * 0.5;
      }
      for (const y of walls) {
        // pylons are solid: the pilot cannot stand inside one
        if (Math.hypot(qx - y.x, qy - y.y) < y.r + pr) c += 18;
      }
      for (const z of pools) {
        // corrosive ground is plain to see: a player walks around it, not through
        if (Math.hypot(qx - z.x, qy - z.y) < z.r + pr + 6) c += 30;
      }
      return c;
    }

    const H = cfg.lookahead || [0.15, 0.35, 0.6];
    const safe = foes.length === 0 || danger(px, py, 0) < 1.5;
    const pull = (safe ? 1.2 : 0.4) * cfg.greed;
    let best = DIRS[16], bestCost = Infinity, nearCost = 0;
    for (const [dx, dy] of DIRS) {
      let cost = 0, first = 0;
      for (let k = 0; k < H.length; k++) {
        const h = H[k];
        let qx = px + dx * spd * h, qy = py + dy * spd * h;
        qx = Math.max(pr, Math.min(w.worldW - pr, qx)); qy = Math.max(pr, Math.min(w.worldH - pr, qy));
        const c = danger(qx, qy, h);
        if (k === 0) first = c;
        cost += c * (k === 0 ? 1.4 : 1);
      }
      cost -= pull * (dx * gx + dy * gy) * 1.5;
      cost -= 0.35 * (dx * prevX + dy * prevY);       // keep a heading; no dithering
      cost += rnd() * cfg.jitter * 2;                   // misreads
      if (cost < bestCost) { bestCost = cost; best = [dx, dy]; nearCost = first; }
    }
    let [ox, oy] = best;
    if (cfg.jitter > 0 && (ox || oy)) {
      const a = Math.atan2(oy, ox) + (rnd() - 0.5) * cfg.jitter;
      ox = Math.cos(a); oy = Math.sin(a);
    }
    prevX = ox; prevY = oy;
    const out = { x: ox, y: oy, dash: false, ult: false };

    // ---- verbs ----
    // Dash when the best walking option still collides within a fraction of a
    // second: pick the dash heading whose landing spot is safest.
    if (nearCost >= 20 && p.dash.charges > 0 && rnd() < cfg.dashSkill) {
      const reach = spd * (p.dash.power || 5.2) * (p.dash.dur || 0.15);
      let dBest = null, dCost = Infinity;
      for (const [dx, dy] of DIRS) {
        if (!dx && !dy) continue;
        const qx = Math.max(pr, Math.min(w.worldW - pr, px + dx * reach));
        const qy = Math.max(pr, Math.min(w.worldH - pr, py + dy * reach));
        const c = danger(qx, qy, 0.2) + danger(qx, qy, 0.45);
        if (c < dCost) { dCost = c; dBest = [dx, dy]; }
      }
      // only when the landing spot is clearly better than walking: a wasted charge
      // is a dash you will not have when it matters
      if (dBest && dCost < nearCost * 0.5) { out.x = dBest[0]; out.y = dBest[1]; out.dash = true; prevX = dBest[0]; prevY = dBest[1]; }
    }
    if (p.ult.charge >= p.ult.max && rnd() < cfg.ultSkill) {
      if (w.boss || nearCount >= 14 || hpFrac < 0.4) out.ult = true;
    }
    return out;
  }

  T.setBot(dt => {
    const w = W(), p = w.player;
    // ---- telemetry ----
    const hp = p.health;
    if (lastHp !== null && hp < lastHp - 1e-6) {
      const lost = lastHp - hp;
      log.damageTaken += lost; secDmg += lost; log.hits++;
    }
    lastHp = hp;
    const frac = hp / p.maxHealth;
    if (frac < secMinHp) secMinHp = frac;
    if (frac < log.minHpFrac) log.minHpFrac = frac;
    if (frac < 0.35) log.lowHpSeconds += dt;
    if (frac < 0.15) log.critSeconds += dt;
    if (p.level !== lastLevel) { lastLevel = p.level; }
    if (w.boss) log.bossSeconds += dt;
    // a pickup that was next to the pilot last tick and is gone now was collected
    const live = new Set(w.pickups);
    for (const pk of nearPickups) {
      if ((!live.has(pk) || pk.dead) && !seenPickups.has(pk)) {
        seenPickups.add(pk);
        log.pickups[pk.kind] = (log.pickups[pk.kind] || 0) + 1;
      }
    }
    nearPickups = w.pickups.filter(pk => !pk.dead && Math.hypot(pk.x - p.x, pk.y - p.y) < 90);
    secAcc += dt;
    if (secAcc >= 1 - 1e-9) {
      secAcc -= 1;
      let alive = 0;
      for (const e of w.enemies) if (!e.dead) alive++;
      const est = T.estimate();
      log.samples.push({
        t: Math.round(w.elapsed), hp: +frac.toFixed(3), minHp: +secMinHp.toFixed(3),
        dmg: +secDmg.toFixed(1), lvl: p.level, alive, kills: w.killCount,
        dps: Math.round(est.dps), ehp: Math.round(est.ehp), boss: w.boss ? w.boss.bossType : null,
        pressure: +w.pressure.toFixed(2), threat: w.threatLevel,
      });
      secMinHp = frac; secDmg = 0;
    }

    // ---- control ----
    if (tick++ % cfg.reactEvery === 0) {
      held = decide();
      if (held.dash) log.dashes++;
      if (held.ult) log.ults++;
      const o = held;
      held = { x: o.x, y: o.y, dash: false, ult: false };
      return o;
    }
    return held;
  });
}

/* Level-up policy, also run in-page. Returns the index of the card to take.
   - 'random' : a player who does not read the cards.
   - 'greedy' : evolutions first, then the best preview gain, weighted toward
                damage early and hull when hurt (what the card UI teaches). */
export function chooseCard(policy, rngValue) {
  // Copy of the evolution recipes in index.html (`req`), which the card UI shows.
  const EVO_RECIPES = [
    [['pierce', 3], ['projspeed', 2]], [['blades', 4]], [['chain', 3]], [['gravity', 2], ['nova', 2]],
    [['explosive', 3], ['multishot', 2]], [['cryo', 3], ['nova', 2]], [['drone', 4]],
    [['execute', 3], ['crit', 3]], [['phasedash', 3], ['dashcool', 2]],
  ];
  const T = window.__neon_test;
  const picks = T.picks();
  if (!picks.length) return -1;
  if (policy === 'random') return Math.floor(rngValue * picks.length);
  // A new player mostly takes whatever looks good and does not yet know what an
  // evolution is: random 70% of the time, the best-looking card otherwise.
  if (policy === 'casual' && rngValue < 0.7) return Math.floor(rngValue / 0.7 * picks.length);
  const evo = policy === 'casual' ? -1 : picks.findIndex(o => o.evo);
  if (evo >= 0) return evo;
  const p = T.world().player;
  const hurt = 1 - p.health / p.maxHealth;
  let focus = null, focusDone = 0;
  for (const req of EVO_RECIPES) {
    if (req.every(([id, n]) => (p.up[id] || 0) >= n)) continue;
    const done = req.reduce((a, [id, n]) => a + Math.min(n, p.up[id] || 0) / n, 0) / req.length;
    if (done > focusDone) { focusDone = done; focus = req; }
  }
  let best = 0, bestScore = -Infinity;
  picks.forEach((o, i) => {
    const g = T.gain(i) || { dps: 0, ehp: 0 };
    let sc = g.dps + g.ehp * (0.55 + hurt) + rngValue * 0.02 * i;
    // A practised player builds toward an evolution they have already started.
    // Commits to the one recipe furthest along and nudges cards that advance it;
    // the nudge is small next to a typical card's 3-15% gain.
    if (policy === 'planner' && focus && focus.some(([id, n]) => id === o.id && (p.up[id] || 0) < n)) sc += 0.03;
    if (sc > bestScore) { bestScore = sc; best = i; }
  });
  return best;
}
