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
    lowHpSeconds: 0, critSeconds: 0, minHpFrac: 1,
  };
  let tick = 0, held = { x: 0, y: 0, dash: false, ult: false };
  let lastHp = null, secAcc = 0, secMinHp = 1, secDmg = 0, lastLevel = 1;
  let wanderAng = rnd() * Math.PI * 2;

  function decide() {
    const w = W(), p = w.player;
    const px = p.x, py = p.y, pr = p.radius;
    const hpFrac = p.health / p.maxHealth;
    let fx = 0, fy = 0, danger = 0, emergency = false;
    let edx = 0, edy = 0;   // escape direction for a dash
    const sight2 = cfg.sight * cfg.sight;

    // ---- bodies ----
    let nearCount = 0, cx = 0, cy = 0;
    for (const e of w.enemies) {
      if (e.dead) continue;
      const dx = px - e.x, dy = py - e.y, d2 = dx * dx + dy * dy;
      if (d2 > sight2) continue;
      const d = Math.sqrt(d2) || 1;
      const gap = Math.max(4, d - e.radius - pr);
      nearCount++; cx += e.x; cy += e.y;
      let wgt = (e.boss ? 3.2 : e.elite ? 1.6 : 1) * (e.dmg || 8) / 10;
      // Things that blow up when they die are read from their colour and kept at
      // arm's length: volatile elites (165px blast) and bombers (92px).
      const blast = (e.elite && e.eliteMod && e.eliteMod.key === 'volatile') ? 170 : e.bomber ? 100 : 0;
      if (blast && d < blast + 40 * cfg.bulletSense) {
        const k = 2.5 * cfg.bulletSense * (1 - d / (blast + 40));
        fx += dx / d * k; fy += dy / d * k; danger += k;
      }
      // A telegraphed ground strike (Void Reaper): get out of the circle.
      if (e.telegraph && rnd() < 0.5 + cfg.bulletSense * 0.5) {
        const t = e.telegraph, tx = px - t.x, ty = py - t.y, td = Math.hypot(tx, ty) || 1;
        if (td < t.r + pr + 25) {
          const k = 8 * (1 - td / (t.r + pr + 25)) + 2;
          fx += tx / td * k; fy += ty / td * k; danger += k;
          if (t.timer < 0.3) { emergency = true; edx += tx / td; edy += ty / td; }
        }
      }
      if (e.bomber && e.fuse >= 0) { wgt *= 4; if (d < 120) { emergency = true; edx += dx / d; edy += dy / d; } }
      const f = wgt * 1800 / (gap * gap + 400);
      fx += dx / d * f; fy += dy / d * f;
      danger += f;
      // committed charges: lancer runs and juggernaut dashes. Step off the lane.
      const lane = (e.lancer && (e.chargeState === 'wind' || e.chargeState === 'run'))
                || (e.boss && (e.chargeState === 'telegraph' || e.chargeState === 'dash'));
      if (lane) {
        const ang = e.lancer ? e.aimAng : Math.atan2(e.chargeDirY, e.chargeDirX);
        const ux = Math.cos(ang), uy = Math.sin(ang);
        const proj = dx * ux + dy * uy;   // how far down the lane the pilot is
        const perp = dx * -uy + dy * ux;  // signed distance off the lane
        if (proj > -20 && Math.abs(perp) < e.radius + pr + 30 && proj < 700) {
          const s = perp >= 0 ? 1 : -1;
          const k = 6 * (1 - Math.abs(perp) / (e.radius + pr + 30));
          fx += -uy * s * k * 3; fy += ux * s * k * 3;
          danger += k;
          const running = e.chargeState === 'run' || e.chargeState === 'dash';
          if (running && proj < 260) { emergency = true; edx += -uy * s; edy += ux * s; }
        }
      }
      if (gap < 10 && !e.boss) { emergency = emergency || hpFrac < 0.6; edx += dx / d; edy += dy / d; }
    }

    // ---- enemy rounds ----
    if (cfg.bulletSense > 0) {
      for (const b of w.ebullets) {
        if (!b.active) continue;
        const rx = px - b.x, ry = py - b.y;
        if (rx * rx + ry * ry > sight2) continue;
        const vv = b.vx * b.vx + b.vy * b.vy || 1;
        const t = (rx * b.vx + ry * b.vy) / vv;        // time of closest approach
        if (t < 0 || t > 1.2) continue;
        const mx = rx - b.vx * t, my = ry - b.vy * t;  // miss vector
        const miss = Math.hypot(mx, my);
        const need = b.radius + pr + 12;
        if (miss > need + 30) continue;
        if (rnd() > cfg.bulletSense) continue;          // not every round is read
        const m = miss || 1;
        const k = (1 - Math.min(1, miss / (need + 30))) * 5 / (t + 0.15);
        fx += mx / m * k; fy += my / m * k;
        danger += k;
        if (t < 0.18 && miss < need) { emergency = true; edx += mx / m; edy += my / m; }
      }
    }

    // ---- ground hazards ----
    for (const h of w.hazards) {
      if (h.dead) continue;
      const dx = px - h.x, dy = py - h.y, d = Math.hypot(dx, dy) || 1;
      if (d < h.r + 40) {
        const k = 4 * (1 - (d - h.r) / 40);
        fx += dx / d * k; fy += dy / d * k;
        danger += k * 0.5;
      }
    }

    // ---- walls ----
    const m = 260;
    if (px < m) fx += (m - px) / m * 3;
    if (py < m) fy += (m - py) / m * 3;
    if (px > w.worldW - m) fx -= (px - (w.worldW - m)) / m * 3;
    if (py > w.worldH - m) fy -= (py - (w.worldH - m)) / m * 3;

    // ---- crowd: orbit rather than back straight into a wall ----
    if (nearCount > 3) {
      cx /= nearCount; cy /= nearCount;
      const dx = px - cx, dy = py - cy, d = Math.hypot(dx, dy) || 1;
      const s = cfg.orbitDir;
      fx += (-dy / d) * s * 0.9; fy += (dx / d) * s * 0.9;
    }

    // ---- wants ----
    const safe = danger < 1.2;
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
    const pull = (safe ? 1.0 : 0.35) * cfg.greed;
    if (target) {
      const dx = target.x - px, dy = target.y - py, d = Math.hypot(dx, dy) || 1;
      fx += dx / d * pull; fy += dy / d * pull;
    } else {
      // keep moving: a standing target is the easiest one to hit
      wanderAng += (rnd() - 0.5) * 0.4;
      fx += Math.cos(wanderAng) * 0.5; fy += Math.sin(wanderAng) * 0.5;
      // drift back toward the middle of the map
      fx += (w.worldW / 2 - px) / w.worldW * 0.6; fy += (w.worldH / 2 - py) / w.worldH * 0.6;
    }

    let ang = Math.atan2(fy, fx) + (rnd() - 0.5) * 2 * cfg.jitter;
    const mag = Math.hypot(fx, fy);
    const out = { x: mag > 0.05 ? Math.cos(ang) : 0, y: mag > 0.05 ? Math.sin(ang) : 0, dash: false, ult: false };

    // ---- verbs ----
    if (emergency && p.dash.charges > 0 && rnd() < cfg.dashSkill) {
      const el = Math.hypot(edx, edy);
      if (el > 0.01) { out.x = edx / el; out.y = edy / el; }
      out.dash = true;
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
  const T = window.__neon_test;
  const picks = T.picks();
  if (!picks.length) return -1;
  if (policy === 'random') return Math.floor(rngValue * picks.length);
  const evo = picks.findIndex(o => o.evo);
  if (evo >= 0) return evo;
  const p = T.world().player;
  const hurt = 1 - p.health / p.maxHealth;
  let best = 0, bestScore = -Infinity;
  picks.forEach((o, i) => {
    const g = T.gain(i) || { dps: 0, ehp: 0 };
    const sc = g.dps + g.ehp * (0.55 + hurt) + rngValue * 0.02 * i;
    if (sc > bestScore) { bestScore = sc; best = i; }
  });
  return best;
}
