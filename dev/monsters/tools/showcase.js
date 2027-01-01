// Injected into the running engine page by a browser driver to stage showcase shots.
(() => {
  const G = window.__game, c = G.ctx, T = c.THREE, S = c.monsters, W = c.world, P = c.player;
  S.ambientSpawning = false; S.despawn();
  const V = (x, y, z) => new T.Vector3(x, y, z);
  // find an open, flat patch near the start
  const open = (p, r) => {
    const h0 = W.floorHeight(p.x, p.z, p.y + 50);
    for (let i = 0; i < 16; i++) for (const k of [0.5, 1]) { const a = (i / 16) * 6.283, x = p.x + Math.cos(a) * r * k, z = p.z + Math.sin(a) * r * k; if (W.isWater(x, z) || Math.abs(W.floorHeight(x, z, h0 + 80) - h0) > 1.2) return false; }
    return true;
  };
  let O = P.position.clone();
  search: for (let r = 0; r < 600; r += 15) for (let i = 0; i < 24; i++) { const a = (i / 24) * 6.283; const p = V(W.startPoint.x + Math.cos(a) * r, W.startPoint.y, W.startPoint.z + Math.sin(a) * r); if (!W.isWater(p.x, p.z) && open(p, 22)) { O = p; break search; } }
  O.y = W.floorHeight(O.x, O.z, O.y + 50);
  // stage frame: +f points away from the camera, +r to screen right
  let yaw = 0; const at = (r, f, y = 0) => { const fx = -Math.sin(yaw), fz = -Math.cos(yaw); const p = V(O.x + fx * f - fz * r, 0, O.z + fz * f + fx * r); p.y = W.floorHeight(p.x, p.z, O.y + 5) + y; return p; };
  const cam = { p: V(), t: V(), fov: 45 };
  c.cam.setCinematic((dt, k) => { k.position.copy(cam.p); k.lookAt(cam.t); if (k.fov !== cam.fov) { k.fov = cam.fov; k.updateProjectionMatrix(); } });
  const look = (r, y, f, tr, ty, tf, fov = 45) => { cam.p.copy(at(r, f, y)); cam.t.copy(at(tr, tf, ty)); cam.fov = fov; };
  const face = (m, p) => { m.yaw = Math.atan2(-(p.x - m.position.x), -(p.z - m.position.z)); };
  const cat = Object.fromEntries(S.catalog.map((m) => [m.kind, m]));
  let seed = 7; const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const spawn = (k, r, f, o = {}) => S.spawn(k, at(r, f), { level: cat[k].minLevel, ...o });
  const hold = [];
  const tick = (dt) => { for (const [m, y] of hold) { m.position.y = O.y + y; m.velocity.set(0, 0, 0); m.object.position.copy(m.position); } G.step(1, dt, false); };
  const clear = () => { S.despawn(); hold.length = 0; c.city.clear?.(O, 80); if ('density' in c.city) c.city.density = 0; };
  const hide = (h) => P.avatar.setVisible(!h);

  const LINE = [['rex', -1.5, 14, 1.1], ['golem', 8.5, 12, -0.3], ['trike', -9.5, 10.5, 0.8], ['pteranodon', 7, 17, 0.5, 8.5], ['brute', 4.2, 8, -0.2], ['kraken', -5, 7.5, 0.4], ['ursine', 10, 6.5, -0.8],
    ['werewolf', -0.8, 4.5, 0.2], ['rotstag', 6.8, 4.5, -0.7], ['croc', -8.5, 4.5, 1.1], ['weaver', 9.5, 2, -0.7], ['stalker', 2.2, 1.8, -0.2], ['hound', -3.2, 1.8, 0.7], ['crab', 5, 0.3, -0.3], ['tarantula', -0.4, -0.3, 0.3], ['beetle', -6.3, 0.5, 0.8]];
  const api = {
    O, S, c,
    async load() { const ms = S.catalog.filter((m) => !m.tags.includes('boss')).map((m) => S.spawn(m.kind, at(0, 0), { level: m.minLevel })); while (ms.some((m) => !m.model)) await new Promise((r) => setTimeout(r, 100)); S.despawn(); },
    stage(y, sun) { yaw = y; if (sun !== undefined) G.render.aimSun(sun); },
    lineup() {
      clear(); S.passive = true; S.rand = () => 0.7; hide(true); P.teleport(at(0, -30));
      for (const [k, r, f, tw, y] of LINE) { const m = spawn(k, r, f); face(m, at(r * 0.4, -20)); m.yaw += tw; if (y) hold.push([m, y]); }
      for (let i = 0; i < 45; i++) tick(1 / 30);
    },
    look, tick,
    draw(n = 1, dt = 1 / 30) { for (let i = 0; i < n; i++) tick(dt); G.render.render(dt, dt); },
    // ---- action reel ----
    reel() {
      const shots = []; let t = 0, cur = -1;
      P.avatar.flash = () => {}; const imp = P.applyImpulse.bind(P); P.applyImpulse = (v) => imp(v.clone().multiplyScalar(0.35));
      const fight = (list, lvl) => { P.maxHealth = 1e7; P.health = 1e7; clear(); S.passive = false; S.rand = rng; hide(false); P.teleport(at(0, 0)); P.invulnerable = false; return list.map(([k, r, f, o]) => { const m = spawn(k, r, f, { level: lvl, alert: true, ...o }); face(m, P.position); return m; }); };
      const force = (m, id) => { const a = m.attacks.find((a) => a.id === id); if (a && m.alive) { S.interrupt(m); S.begin(m, a, P); } };
      const kill = (m, type, kb) => c.combat.damage(m, { amount: m.maxHealth * 3, type, source: P, knockback: kb });
      const once = (s, k, fn) => { if (!s[k]) { s[k] = 1; fn(); } };
      const kb = (r, f, y) => at(r, f).sub(at(0, 0)).setY(y);
      shots.push({ d: 3, init(s) { s.m = fight([['hound', -4, 9], ['hound', 3, 10], ['stalker', -1, 6], ['stalker', 2, 8], ['tarantula', -6, 9]], 5); },
        run(s, u) { look(-5.5 + u * 2.5, 1.7, -6.5, 0, 1.0, 2.5, 50); if (u > 0.1) once(s, 'l', () => force(s.m[0], 'leap')); if (u > 0.6) once(s, 'a', () => kill(s.m[2], 'physical', kb(0, 10, 7))); if (u > 0.7) once(s, 'b', () => kill(s.m[1], 'fire')); } });
      shots.push({ d: 3, init(s) { s.m = fight([['werewolf', 0, 12], ['croc', -9, 8], ['beetle', 4, 15]], 20); },
        run(s, u) { look(8 - u * 3, 2.4, -8, -0.5, 1.5, 3.5, 52); if (u > 0.05) once(s, 'a', () => force(s.m[0], 'leap')); if (u > 0.25) once(s, 'b', () => force(s.m[1], 'charge')); if (u > 0.1) once(s, 'c', () => force(s.m[2], 'charge')); } });
      shots.push({ d: 3, init(s) { s.m = fight([['brute', 1, 7], ['kraken', -7, 12], ['weaver', 8, 11]], 32); },
        run(s, u) { look(-5 + u * 4, 2.2, -7, 0.5, 2.2, 6, 52); if (u > 0.15) once(s, 'a', () => force(s.m[0], 'slam')); if (u > 0.3) once(s, 'b', () => force(s.m[1], 'grapple')); if (u > 0.2) once(s, 'c', () => force(s.m[2], 'brood')); } });
      shots.push({ d: 3.2, init(s) { s.m = fight([['trike', -16, 10], ['ursine', 9, 11, { elite: true }], ['pteranodon', -2, 26]], 42); },
        run(s, u) { look(5 - u * 6, 2.4, -9, -1, 3, 6, 58); if (u > 0.05) once(s, 'a', () => force(s.m[0], 'charge')); if (u > 0.15) once(s, 'b', () => force(s.m[1], 'volley')); if (u > 0.35) once(s, 'c', () => force(s.m[2], 'dive')); } });
      shots.push({ d: 3.6, init(s) { s.m = fight([['rex', -4, 12], ['golem', 8, 12]], 50); },
        run(s, u) { look(-8 + u * 6, 1.6, -7, 1.5, 3.8, 10, 58); if (u > 0.03) once(s, 'a', () => force(s.m[0], 'roar')); if (u > 0.15) once(s, 'b', () => force(s.m[1], 'lob')); if (u > 0.5) once(s, 'c', () => kill(s.m[1], 'energy')); } });
      shots.push({ d: 2.6, init() { api.lineup(); }, run(s, u) { look(-5 + u * 8, 2.8 + u * 0.6, -14 + u, 0.5, 3.4, 7, 50); } });
      const total = shots.reduce((a, s) => a + s.d, 0);
      api.next = (dt, skip) => {
        let acc = 0, i = 0; while (i < shots.length - 1 && t >= acc + shots[i].d) acc += shots[i++].d;
        const s = shots[i]; if (i !== cur) { cur = i; s.st = {}; s.init(s.st); s.run(s.st, 0); for (let k = 0; k < 3; k++) tick(dt); G.render.pipeline?.cut?.(); }
        P.health = P.maxHealth; G.render.fx.hurt = 0; P.controlEnabled = false; s.run(s.st, Math.min(1, (t - acc) / s.d)); if (skip) tick(dt); else api.draw(1, dt); t += dt;
      };
      api.seek = (x) => { t = x; };
      api.skip = (sec) => { for (let i = 0; i < sec * 24; i++) api.next(1 / 24, true); api.next(1 / 24); };
      return total;
    },
  };
  window.__show = api;
})();
