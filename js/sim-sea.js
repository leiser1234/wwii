/* THE RULES for a surface battle. No drawing in here, so it runs in Node (see test/batch.js).
   Meters, seconds, degrees. x = east, y = north. Same seed and same orders give the same battle.
   Nothing rolls "a hit": every shell is aimed, flies for its real time, and lands somewhere. If the ship is there when it lands, it is hit. */
(function (G) {
  const T = G.Tracks || require('./tracks.js'), { RAD, KN, norm, diff, hm } = T, clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const STEP = .5;
  /* Tuned by running hundreds of battles against the record. These are the estimates; the sourced figures are in the data file. */
  const TUNE = {
    rangefinder: { bismarck: .016, prinzEugen: .02, hood: .034, pow: .026, norfolk: .04, suffolk: .04 }, // first range guess, as a share of the range
    learn: .55, spot: .0175, drift: 9, skill: { bismarck: .85, prinzEugen: 1.6, hood: 1.6, pow: 1.4, norfolk: 1.7, suffolk: 1.7 },            // how fast splashes correct the range, how well they are seen, how much is lost each second in a turn
    spread: .0078, side: .0019, side0: .0045,       // pattern length, pattern width, first error in direction, as shares of the range
    lag: 22, magazine: .8, magazineOther: .07, jam: .12, smokeLife: 260
  };
  const rngOf = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const lerpT = (tab, x, c) => { if (!tab) return 0; if (x <= tab[0][0]) return c === undefined ? tab[0][1] : tab[0][c] * (tab[0][0] ? Math.min(1, x / tab[0][0]) ** (c === 1 || c === 2 ? 1 : 0) : 1); for (let i = 1; i < tab.length; i++) if (x <= tab[i][0]) { const a = tab[i - 1], b = tab[i], f = (x - a[0]) / (b[0] - a[0]), k = c === undefined ? 1 : c; return a[k] + (b[k] - a[k]) * f; } const a = tab[tab.length - 2], b = tab[tab.length - 1], k = c === undefined ? 1 : c; return b[k] + (b[k] - a[k]) * (x - b[0]) / (b[0] - a[0]); };

  class SeaSim {
    constructor(B, o = {}) {
      this.B = B; this.o = o; this.player = o.player || null; this.rand = rngOf(((o.seed || 1) * 7919 + 13) | 0); this.t0 = hm(B.start); this.t = this.t0; this.ev = []; this.log = []; this.notes = []; this.shells = []; this.smoke = []; this.over = null; this.timers = []; this.asked = {}; this.flags = {}; this.sid = 0;
      this.wind = B.env.wind.v; this.plan = Object.assign({ gb: 'hist', de: 'hist' }, o.plan || {}); this.ch = Object.assign({ order: 'hist', van: 'hood', form: 'close', fire: 'wait' }, o.choices || {}); this.script = !!o.watch; this.rec = T.build(B);
      if (this.ch.cruisers === 'engage') this.flags.cruisers = true; this.S = {}; this.ships = B.ships.map(s => this.make(s)); this.pair = { gb: ['hood', 'pow'], de: ['prinzEugen', 'bismarck'] }; this.flag = { gb: 'hood', de: 'bismarck' };
      this.group = { gb: { course: 240, speed: 28, form: this.ch.form }, de: { course: 220, speed: 28, form: 'close' } }; this.fireOK = { gb: false, de: false }; this.known = { gb: false, de: false }; this.lastFire = -1e9; this.first = null; this.tracks = {}; this.stats = {};
      if (this.ch.van === 'pow') this.swap('hood', 'pow'); if (this.ch.order === 'swap') this.swap('bismarck', 'prinzEugen');
      for (const s of this.ships) { this.tracks[s.id] = []; this.stats[s.id] = { shots: 0, salvos: 0, hits: 0, taken: [] }; }
      this.lead = { gb: this.ch.van, de: this.ch.order === 'swap' ? 'bismarck' : 'prinzEugen' }; this.side('gb').forEach(s => s.target = this.lead.de); this.side('de').forEach(s => s.target = null); this.S.norfolk.target = this.S.suffolk.target = 'bismarck';
    }
    make(d) {
      const p = this.rec.units[d.id].at(this.t0), g = this.B.guns[d.gun], s = { id: d.id, d, side: d.side, name: d.name, x: p.x, y: p.y, px: p.x, py: p.y, h: p.heading, ph: p.heading, v: p.speed, w: 0, course: p.heading, speed: p.speed, vmax: d.maxSpeed, gun: g, L: d.length, W: d.beam, helm: .5, target: null, hold: true, smoking: false, flood: 0, fire: 0, power: 1, director: 1, bridge: 1, jam: 0, sunk: 0, dead: 0, kill: 0, nextShot: 0, half: 0, ev: null, evT: 0, fc: null, big: g.shellKg > 500 };
      s.tur = d.turrets.map((t, i) => ({ n: t.n, g: t.g, end: t.end, i, a: t.end === 'fore' ? 0 : 180, out: 0, bad: new Array(t.g).fill(0), load: [-99, -99], pos: t.end === 'fore' ? .27 - .08 * d.turrets.slice(0, i).filter(q => q.end === 'fore').length : -.22 - .08 * d.turrets.slice(0, i).filter(q => q.end === 'aft').length }));
      this.S[d.id] = s; return s;
    }
    swap(a, b) { const A = this.S[a], C = this.S[b]; for (const k of ['x', 'y', 'px', 'py']) { const v = A[k]; A[k] = C[k]; C[k] = v; } this.flags.swapped = 1; }
    side(k) { return this.pair[k].map(i => this.S[i]); } alive(k) { return this.side(k).filter(s => !s.kill); } foe(s) { return s.side === 'gb' ? 'de' : 'gb'; }
    n(sd = 1) { let u = 0, v = 0; while (!u) u = this.rand(); v = this.rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.28318 * v) * sd; }
    say(kind, text, to) { this.log.push({ t: this.t, kind, text, to: to || null }); if (!to || !this.player || to === this.player) this.ev.push({ e: 'log', kind, text }); }
    note(text) { this.notes.push({ t: this.t, text }); }
    after(dt, fn) { this.timers.push({ t: this.t + dt, fn }); }
    rel(a, b) { const f = T.flat(a, b); return { range: f.range, bearing: f.bearing, off: diff(f.bearing, a.h) }; }
    get flagship() { return this.S[this.flag[this.player || 'gb']]; }

    /* ---------- orders. Everything a player can do goes through here, and the computer admirals use the same door ---------- */
    order(side, o) {
      const g = this.group[side], mine = side === this.player, own = this.flag[side], who = this.alive(side); if (!who.length || this.over) return; const wait = o.now ? 0 : g.form === 'open' ? 6 : 18; // flag hoist, answer, and "execute" for ships turning together
      const send = (txt, fn) => { if (mine && txt && !o.auto) this.say('info', txt); this.after(wait, fn); };
      if (o.type === 'course') { const c = norm(Math.round(o.course)); g.course = c; send(`Signal hoisted: ${g.form === 'open' ? 'steer' : 'ships turn together to'} ${String(c).padStart(3, '0')}°.`, () => { for (const s of this.alive(side)) if (g.form === 'close' || s.id === own) { s.course = c; s.ev = null; s.helm = o.hard ? 1.1 : .5; } }); }
      if (o.type !== 'speed' && ['course', 'away'].includes(o.type) && !o.auto) g.auto = null;
      if (o.type === 'engage') { g.auto = 'engage'; g.away = 0; if (mine) { this.say('info', 'Close the enemy and keep the guns bearing.'); this.note('Ordered the ships to close and engage.'); } this.steerIn(side, 1); }
      if (o.type === 'speed') { g.speed = clamp(o.speed, 0, 32); send(`Speed ${Math.round(g.speed)} knots.`, () => { for (const s of this.alive(side)) s.speed = g.speed; }); }
      if (o.type === 'fire') { this.fireOK[side] = o.on; if (mine) this.say('info', o.on ? 'Open fire.' : 'Check fire.'); if (mine) this.note(o.on ? 'Gave the order to open fire.' : 'Ordered cease fire.'); }
      if (o.type === 'target') { const L = o.by ? [this.S[o.by]] : who, name = this.label(o.id, side); send(`${o.by ? this.S[o.by].name : 'Both ships'}: engage ${name}.`, () => { for (const s of L) if (s.target !== o.id) { s.target = o.id; s.fc = null; } }); if (mine) this.note(`Ordered fire on ${name}.`); }
      if (o.type === 'form') { g.form = o.form; if (mine) { this.say('info', o.form === 'open' ? 'Prince of Wales is free to steer her own course.'.replace('Prince of Wales', side === 'gb' ? (own === 'hood' ? 'Prince of Wales' : 'Hood') : 'Prinz Eugen') : 'Ships will turn together.'); this.note(o.form === 'open' ? 'Let the second ship fight independently.' : 'Kept the ships turning together.'); } if (o.form === 'close') for (const s of who) { s.course = g.course; } }
      if (o.type === 'smoke') { for (const s of who) if (!o.by || s.id === o.by) s.smoking = o.on; if (mine) this.say('info', o.on ? 'Make smoke.' : 'Stop making smoke.'); }
      if (o.type === 'cruisers') { this.flags.cruisers = o.on; if (mine) { this.say('info', o.on ? 'Signal to Norfolk and Suffolk: close and engage.' : 'Norfolk and Suffolk: keep shadowing.'); this.note(o.on ? 'Called the two shadowing cruisers into the fight.' : 'Sent the cruisers back to shadowing.'); } }
      if (o.type === 'away') { const e = this.near(side); if (!e) return; const me = this.S[own].kill ? who[0] : this.S[own]; const c = norm(this.rel(e, me).bearing + (o.bias || 0)); g.away = 1; this.flags['away_' + side] = this.t; if (mine) this.note('Broke off the action.'); this.order(side, { type: 'course', course: c, hard: 1, now: o.now }); this.order(side, { type: 'speed', speed: 32, now: 1 }); if (o.smoke !== false) this.order(side, { type: 'smoke', on: true }); }
    }
    steerIn(side, now) { const g = this.group[side], own = this.S[this.flag[side]], e = this.near(side); if (!e || own.kill) return; const r = this.rel(own, e), sg = diff(e.h, r.bearing) >= 0 ? 1 : -1, c = norm(r.bearing + sg * (r.range > 20500 ? 38 : r.range > 15500 ? 56 : r.range > 12500 ? 84 : 104)); if (now || Math.abs(diff(c, g.course)) > 7) this.order(side, { type: 'course', course: c, auto: 1 }); }
    near(side) { const F = this.alive(side === 'gb' ? 'de' : 'gb'), me = this.S[this.flag[side]]; return F.sort((a, b) => T.flat(me, a).range - T.flat(me, b).range)[0]; }

    /* ---------- what each side thinks it sees ---------- */
    label(id, viewer) { const s = this.S[id]; if (!viewer || s.side === viewer || this.known[viewer]) return s.name; if (s.side === 'de') return id === this.lead.de ? 'the leading ship' : 'the second ship'; if (this.known[viewer] === false && this.t < hm('05:43')) return 'an unknown ship'; return id === this.lead.gb ? 'the right-hand ship' : 'the left-hand ship'; }
    contact(viewer, id) { const s = this.S[id], me = this.S[this.flag[viewer]].kill ? this.alive(viewer)[0] : this.S[this.flag[viewer]]; if (s.side === viewer || !me) return { x: s.x, y: s.y, h: s.h, v: s.v, age: 0, err: 0, own: true };
      const c = s.seen || (s.seen = { t: -1 }); return c.t < 0 ? null : { x: c.x, y: c.y, h: c.h, v: c.v, age: this.t - c.t, err: c.err + Math.max(0, this.t - c.t) * 14, own: false }; }
    look() { // once a second: what lookouts and rangefinders give
      for (const v of ['gb', 'de']) { const W = this.alive(v).concat(v === 'gb' ? [this.S.norfolk, this.S.suffolk] : []); for (const s of this.ships) { if (s.side === v || s.sunk) continue; let best = null; for (const w of W) { const r = T.flat(w, s).range; if (r < 38500 && !this.smoked(w, s) && (!best || r < best.r)) best = { w, r }; }
        if (best) { const wob = Math.sin(this.t / 170 + s.L) * .7 + Math.sin(this.t / 71 + s.W) * .3, e = best.r * .015 * wob, b = T.flat(best.w, s).bearing * RAD, c = s.seen || (s.seen = {}); c.x = s.x + Math.sin(b) * e; c.y = s.y + Math.cos(b) * e; c.h = s.h; c.v = s.v; c.t = this.t; c.err = best.r * .018; } } }
    }
    smoked(a, b) { if (!this.smoke.length) return false; const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy; for (const q of this.smoke) { const f = ((q.x - a.x) * dx + (q.y - a.y) * dy) / L; if (f < .006 || f > .994) continue; const ex = a.x + dx * f - q.x, ey = a.y + dy * f - q.y; if (ex * ex + ey * ey < q.r * q.r * .7) return true; } return false; }

    /* ---------- movement ---------- */
    move(s, dt) {
      s.px = s.x; s.py = s.y; s.ph = s.h; if (s.sunk) return;
      if (this.script && !['norfolk', 'suffolk'].includes(s.id)) { const p = this.rec.units[s.id].at(this.t); s.w = diff(p.heading, s.h) / dt; s.x = p.x; s.y = p.y; s.h = p.heading; s.v = p.speed; if (s.kill) s.v = p.speed; return; }
      if (s.d.shadow && !(this.flags.cruisers && s.side === 'gb') || (s.d.shadow && this.script)) { const o = this.S.bismarck, b = s.d.shadow.bearing * RAD, tx = o.x + Math.sin(b) * s.d.shadow.range, ty = o.y + Math.cos(b) * s.d.shadow.range, d = Math.hypot(tx - s.x, ty - s.y); s.course = d > 900 ? norm(o.h + clamp(diff(norm(Math.atan2(tx - s.x, ty - s.y) / RAD), o.h), -35, 35)) : o.h; s.speed = clamp(o.v + (Math.sin(o.h * RAD) * (tx - s.x) + Math.cos(o.h * RAD) * (ty - s.y)) / 900, 8, s.vmax); }
      else if (s.d.shadow) { const o = this.S.bismarck, r = this.rel(s, o); s.course = r.range > 17000 ? norm(r.bearing + diff(o.h, r.bearing) * .25) : norm(o.h); s.speed = s.vmax; }
      let want = s.ev ? s.ev : s.course, helm = s.helm; const dodge = this.avoid(s); let cap = 99; if (dodge && dodge.c !== null) { want = dodge.c; cap = dodge.sp; helm = 1.1; } if (s.kill) { want = s.h; s.speed = 0; }
      const lim = helm * clamp(s.v / 24, .15, 1), aim = s.jam > this.t ? s.jamDir * .7 : clamp(diff(want, s.h) * .05, -lim, lim); s.w += clamp(aim - s.w, -.06 * dt, .06 * dt); s.h = norm(s.h + s.w * dt);
      const top = Math.min(s.vmax, dodge && dodge.c !== null ? cap : s.speed) * (1 - .3 * Math.min(1, Math.abs(s.w) / 1.1)); s.v += clamp(top - s.v, -(s.kill ? .16 : .09) * dt, .045 * dt); s.x += Math.sin(s.h * RAD) * s.v * KN * dt; s.y += Math.cos(s.h * RAD) * s.v * KN * dt;
    }
    /* Keeping clear. Friends keep clear of the flagship, and everyone keeps clear of wrecks, enemies and ships that can't steer.
       Every two seconds the ship tries out courses and speeds against where the others are heading, two and a half minutes ahead, and takes the smallest change that stays clear. */
    avoid(s) {
      if (s.kill) return null; const A = s.av || (s.av = { t: -9, c: null, sp: null }); if (this.t - A.t < 2) return A; A.t = this.t; A.c = A.sp = null; const O = [], flag = s.id === this.flag[s.side], want = s.ev || s.course;
      for (const o of this.ships) { if (o === s || o.sunk && this.t - o.sunk > 60) continue; const d = Math.hypot(o.x - s.x, o.y - s.y); if (d > 3600) continue; const friend = o.side === s.side && !o.kill; if (friend && flag && o.jam < this.t && d > 260) continue; O.push(o); } if (!O.length) return A;
      const roll = (c, sp) => { // the closest approach if she steers c
        let x = s.x, y = s.y, h = s.h, v = s.v, w = s.w, m = 1e9; const Q = O.map(o => ({ x: o.x, y: o.y, h: o.h, v: o.v, c: o.kill || o.jam > this.t ? o.h : o.course, k: !!(o.kill || o.sunk), r: (o.L + s.L) / 2 }));
        for (let i = 0; i < 38; i++) { const lim = 1.1 * clamp(v / 24, .15, 1), aim = s.jam > this.t ? s.jamDir * .7 : clamp(diff(c, h) * .05, -lim, lim); w += clamp(aim - w, -.24, .24); h += w * 4; v += clamp(Math.min(s.vmax, sp) * (1 - .3 * Math.min(1, Math.abs(w) / 1.1)) - v, -.36, .18); x += Math.sin(h * RAD) * v * KN * 4; y += Math.cos(h * RAD) * v * KN * 4; for (const q of Q) { if (q.k) q.v *= .9; else q.h += clamp(diff(q.c, q.h) * .2, -2.2, 2.2); q.x += Math.sin(q.h * RAD) * q.v * KN * 4; q.y += Math.cos(q.h * RAD) * q.v * KN * 4; m = Math.min(m, Math.hypot(q.x - x, q.y - y) - q.r); } } return m; };
      const near = Math.min(...O.map(o => Math.hypot(o.x - s.x, o.y - s.y) - (o.L + s.L) / 2)), safe = Math.min(230, near + 60), full = Math.min(s.vmax, s.speed); if (roll(want, full) >= safe) return A;
      let best = null; for (const sp of [full, full * .72, full * .45, Math.min(s.vmax, full + 4)]) for (const dc of [0, 12, -12, 25, -25, 40, -40, 60, -60, 85, -85, 120, -120]) { const c = norm(want + dc), m = roll(c, sp), sc = Math.min(m, safe) * 3 - Math.abs(dc) * 1.6 - Math.abs(sp - full) * 5; if (!best || sc > best.sc) best = { sc, c, sp }; } A.c = best.c; A.sp = best.sp; return A;
    }

    /* ---------- gunnery ---------- */
    gunsOn(s, off) { return s.tur.filter(t => t.out <= this.t && (t.end === 'fore' ? Math.abs(off) <= s.d.arc : 180 - Math.abs(off) <= s.d.arc)); }
    guns(s) { return s.tur.reduce((n, t) => n + (t.out > this.t ? 0 : t.bad.filter(b => b <= this.t).length), 0); }
    gunnery(s, dt) {
      if (s.kill || s.sunk) return; const g = s.gun; let tg = s.target && this.S[s.target]; if (tg && (tg.kill || tg.sunk)) { const L = this.alive(this.foe(s)); tg = L[0] || null; s.target = tg ? tg.id : null; s.fc = null; if (tg) s.nextShot = Math.max(s.nextShot, this.t + 25); }
      const r = tg ? this.rel(s, tg) : null; for (const t of s.tur) { if (t.out > this.t) continue; let w = t.end === 'fore' ? 0 : 180; if (r && r.range < 34000) { const lim = s.d.arc; w = t.end === 'fore' ? clamp(r.off, -lim, lim) : norm(180 + clamp(diff(r.off, 180), -lim, lim)); w = diff(w, 0); }
        if (t.end === 'fore') t.a += clamp(w - t.a, -g.trainRate * dt, g.trainRate * dt); else { const a = diff(t.a, 180), b = diff(w, 180); t.a = norm(180 + a + clamp(b - a, -g.trainRate * dt, g.trainRate * dt)); } }
      if (!tg) return; const wind = this.script ? this.B.fire[s.id] : null, ok = this.script ? wind && this.t >= hm(wind[0]) && this.t <= hm(wind[1]) : s.d.shadow ? this.flags.cruisers && r.range < 24500 : this.fireOK[s.side]; if (!ok || r.range > Math.min(g.maxRange, 27500) || this.t < s.nextShot) return;
      const R0 = r.range, blind = this.smoked(s, tg); if (!s.fc || s.fc.id !== tg.id) s.fc = { id: tg.id, e: this.n(TUNE.rangefinder[s.id] * r.range / s.director), d: this.n(TUNE.side0 * r.range), ch: tg.h, cv: tg.v, n: 0, blind: 0 }; const f = s.fc; if (blind) { f.blind = Math.min(90, f.blind + dt); f.e += this.n(R0 * .002); if (f.blind > 20) return; } else f.blind = Math.max(0, f.blind - dt * .4);
      const L = this.gunsOn(s, r.off).filter(t => Math.abs(diff(r.off, t.a)) < 2.5); if (!L.length) return; s.half ^= 1; const shots = []; for (const t of L) { const k = t.g / 2; for (let i = 0; i < t.g; i++) { if (i % 2 !== s.half) continue; if (t.bad[i] > this.t) continue; if (s.id === 'pow' && this.rand() < TUNE.jam) { t.bad[i] = this.t + 70 + this.rand() * 190; if (this.rand() < .34) this.say('warn', `A gun has broken down in ${t.n} turret, Prince of Wales.`, 'gb'); continue; } shots.push([t, i]); } if (k) t.load[s.half] = this.t; }
      s.nextShot = this.t + s.d.every * (.92 + this.rand() * .16) / (.55 + .45 * s.director); if (!shots.length) return;
      /* aim at where the target will be, going by what the plot thinks her course is */
      const tof = lerpT(g.table, r.range, 1), px = tg.x + Math.sin(f.ch * RAD) * f.cv * KN * tof, py = tg.y + Math.cos(f.ch * RAD) * f.cv * KN * tof, br = T.flat(s, { x: px, y: py }), ux = Math.sin(br.bearing * RAD), uy = Math.cos(br.bearing * RAD), R = br.range, id = ++this.sid, zu = []; f.n++;
      for (const [t, i] of shots) { const a = R + f.e + this.n(TUNE.spread * R), b = f.d + this.n(TUNE.side * R), S = { id, from: s.id, on: tg.id, g, t0: this.t, t1: this.t + tof + this.n(.12), sx: s.x, sy: s.y, ex: s.x + ux * a + uy * b, ey: s.y + uy * a - ux * b, ux, uy, R, fall: lerpT(g.table, R, 2) }; this.shells.push(S); zu.push(t.i * 10 + i); this.stats[s.id].shots++; }
      this.stats[s.id].salvos++; this.lastFire = this.t; if (!this.first) { this.first = s.side; this.flags.firstAt = this.t; } if (!this.flags['fired_' + s.id]) { this.flags['fired_' + s.id] = this.t; this.say(s.side === this.player ? 'good' : 'warn', s.side === this.player || !this.player ? `${s.name} opens fire at ${(r.range / 1000).toFixed(1)} km, ${(Math.round(r.range / 914.4) * 1000).toLocaleString('en-US')} yards.` : `Gun flashes from ${this.label(s.id, this.player)}.`); }
      this.ev.push({ e: 'fire', ship: s.id, guns: zu, bearing: br.bearing, big: s.big, tof });
      this.after(tof + 1.5, () => { if (s.kill || !s.fc || s.fc !== f) return; if (this.smoked(s, tg)) return; const c = TUNE.learn / clamp(s.director, .3, 1); f.e = f.e * Math.min(.95, c) + this.n(TUNE.spot * TUNE.skill[s.id] * R / Math.max(.35, s.director)); f.d = f.d * .3 + this.n(.0009 * R); if (Math.abs(f.e) < R * .0065 && !f.str) { f.str = 1; if (s.side === this.player) this.say('good', `${s.name} has straddled the target.`); } });
    }
    land(q) {
      const tg = this.S[q.on], fr = this.S[q.from]; let hit = null, who = null; const back = clamp(9 / Math.tan(q.fall * RAD), 8, 90);
      if (q.forced) { hit = { a: 0, z: 6 }; who = tg; } else for (const s of this.ships) { if (s.sunk || s.side === fr.side) continue; const dx = q.ex - s.x, dy = q.ey - s.y; if (dx * dx + dy * dy > 90000) continue; const fx = Math.sin(s.h * RAD), fy = Math.cos(s.h * RAD);
        for (let u = back; u >= 0; u -= 3) { const X = dx - q.ux * u, Y = dy - q.uy * u, a = (X * fx + Y * fy) / s.L, c = X * fy - Y * fx; if (Math.abs(a) < .5 && Math.abs(c) < s.W / 2 * Math.sqrt(1 - (2 * a) ** 4)) { hit = { a, z: u * Math.tan(q.fall * RAD), under: 0 }; who = s; break; } }
        if (!hit) for (let u = 3; u < 26; u += 4) { const X = dx + q.ux * u, Y = dy + q.uy * u, a = (X * fx + Y * fy) / s.L, c = X * fy - Y * fx; if (Math.abs(a) < .5 && Math.abs(c) < s.W / 2 && this.rand() < .07) { hit = { a, z: -3, under: 1 }; who = s; break; } } if (hit) break; }
      if (hit && this.script && !q.forced) { q.ex += q.ux * 110; q.ey += q.uy * 110; hit = null; }
      if (!hit) { this.ev.push({ e: 'splash', x: q.ex, y: q.ey, big: q.g.shellKg > 500, from: q.from }); return; }
      if (this.script) this.forced(q, who); else this.damage(who, q, hit);
    }
    record(s, q, where, loss) { this.stats[q.from].hits++; this.stats[s.id].taken.push({ t: this.t, by: q.from, where }); s.dead += loss; this.ev.push({ e: 'hit', ship: s.id, big: q.g.shellKg > 500, where, x: q.ex, y: q.ey }); }
    damage(s, q, h) {
      const k = q.g.shellKg > 500 ? 1 : .22, r = this.rand, R = q.R, brg = norm(Math.atan2(q.ux, q.uy) / RAD), ob = Math.abs(Math.sin(diff(brg, s.h) * RAD)), belt = lerpT(q.g.belt, R) * Math.pow(Math.max(.05, ob), 1.25) * (.88 + r() * .24), deck = lerpT(q.g.deck, R) * (.88 + r() * .24), a = h.a, armor = h.z > 2.5 && s.d.beltUp || s.d.belt || 100, dk = Array.isArray(s.d.deck) ? s.d.deck[1] : s.d.deck || 130, own = s.side === this.player, nm = !this.player || own ? s.name : this.label(s.id, this.player), Nm = nm[0].toUpperCase() + nm.slice(1);
      const tell = (where, txt, n) => { this.record(s, q, where, Math.round(n * (.5 + r()))); this.say(own ? 'bad' : 'good', own || !this.player ? txt : `Hit on ${nm}.`); };
      const zone = a > .37 ? 'bow' : a < -.37 ? 'stern' : a > .16 ? 'fmag' : a < -.16 ? 'amag' : 'mid';
      if (h.under) { s.flood += .07 * k; if (r() < .3) s.vmax = Math.max(10, s.vmax - 2 * k); tell('under', `${s.name} is hit below the waterline. She is taking in water.`, 1 * k); return; }
      if (zone === 'bow') { s.flood += .08 * k; s.vmax = Math.max(12, Math.min(s.vmax, s.d.maxSpeed - 2.1 * k * (1 + r()))); s.oil = s.oil || (k > .5 && r() < .8); tell('bow', `${s.name} is hit in the bow. Water is coming in and she is losing speed.`, 2 * k); return; }
      if (zone === 'stern') { s.flood += .06 * k; if (r() < .34 * k) { s.jam = this.t + 90 + r() * 240; s.jamDir = r() < .5 ? -1 : 1; tell('steering', `${s.name} is hit aft. Her rudder has jammed.`, 6 * k); this.say(own ? 'warn' : 'good', own ? 'Hand steering is being manned.' : `${Nm} is turning out of line.`); return; } tell('stern', `${s.name} is hit aft.`, 4 * k); return; }
      const top = h.z > 6.5, plunge = h.z > 4 && q.fall > 9 && r() < .5; if (top && !plunge) { // superstructure and turrets
        const p = r(); const near = s.tur.filter(t => t.out <= this.t && Math.abs(t.pos - a) < .05)[0]; if (near && p < .62) { if (k > .5 || r() < .25) { near.out = r() < .55 * k ? 1e9 : this.t + 120 + r() * 300; tell('turret', `${near.n} turret, ${s.name}, is hit and out of action.`, 18 * k); } else tell('turret', `A shell breaks up on ${near.n} turret, ${s.name}.`, 1); return; }
        if (p < .3) { s.bridge = Math.max(.3, s.bridge - .5 * k); s.director = Math.max(.35, s.director - .2 * k); tell('bridge', `${s.name}'s bridge is hit.`, 14 * k); return; } if (p < .55) { s.director = Math.max(.35, s.director - .45 * k); s.fc = null; tell('director', `${s.name}'s main gun director is hit. The guns are under local control.`, 7 * k); return; }
        s.fire = Math.min(1, s.fire + (.18 + r() * .3) * (k > .5 ? 1 : .8)); tell('deck', `A fire has started on ${s.name}'s upper deck.`, 9 * k); return; }
      const pen = plunge ? deck > dk : belt > armor; if (!pen || r() > .8) { tell('armor', `A shell bursts against ${s.name}'s armor.`, 1 * k); if (r() < .3) s.flood += .02 * k; return; }
      if (zone !== 'mid') { const m = s.id === 'hood' ? TUNE.magazine : TUNE.magazineOther; if (k > .5 && r() < m) { this.stats[q.from].hits++; this.stats[s.id].taken.push({ t: this.t, by: q.from, where: 'magazine' }); this.explode(s); return; } const t = s.tur.filter(z => (z.end === 'fore') === (zone === 'fmag') && z.out <= this.t)[0]; s.flood += .1 * k; if (t && r() < .7 * k) { t.out = 1e9; tell('magazine', `${s.name} is hit deep below ${t.n} turret. The magazine has been flooded and the turret is dead.`, 30 * k); } else tell('hull', `A shell goes through ${s.name}'s armor and bursts inside.`, 22 * k); return; }
      s.power = Math.max(.2, s.power - (.16 + r() * .2) * k); s.vmax = Math.max(0, Math.min(s.vmax, s.d.maxSpeed * (.35 + .65 * s.power))); s.flood += .09 * k; tell('machinery', `${s.name} is hit in the engine spaces and is slowing.`, 26 * k);
    }
    explode(s) {
      const c = s.d.crew; s.kill = this.t; s.dead = c - (s.id === 'hood' ? 3 : Math.round(c * (.02 + this.rand() * .06))); s.smoking = false; this.ev.push({ e: 'boom', ship: s.id }); this.say(s.side === this.player ? 'bad' : 'good', `${s.name} has blown up.`); this.lost(s, 170);
    }
    founder(s) { s.kill = this.t; s.dead += Math.round(s.d.crew * (.25 + this.rand() * .35)); s.dead = Math.min(s.dead, s.d.crew); s.smoking = false; this.ev.push({ e: 'founder', ship: s.id }); this.say(s.side === this.player ? 'bad' : 'good', `${s.name} is sinking.`); this.lost(s, 420); }
    lost(s, sec) {
      this.after(sec, () => { s.sunk = this.t; s.v = 0; this.ev.push({ e: 'sunk', ship: s.id }); this.say(s.side === this.player ? 'bad' : 'good', `${s.name} has gone.`); }); const L = this.alive(s.side); this.flags['lost_' + s.side] = this.t; if (s.id === this.flag[s.side] && L.length) { this.flag[s.side] = L[0].id; this.ev.push({ e: 'flag', side: s.side, ship: L[0].id, from: s.id }); if (s.side === this.player) this.note(`${s.name} was lost and the command passed to ${L[0].name}.`); } this.group[s.side].form = 'close'; if (this.flags.lost_first === undefined) this.flags.lost_first = s.id;
    }
    forced(q, s) { // watch mode: the hits of record, in their places
      const z = q.forced, say = (x, n = 0) => { this.record(s, q, z, n); this.say(s.side === 'gb' ? 'bad' : 'good', x); };
      if (z === 'magazine') { this.stats[q.from].hits++; this.stats[s.id].taken.push({ t: this.t, by: q.from, where: z }); this.explode(s); } else if (z === 'boatdeck') { s.fire = .6; say("Prinz Eugen hits Hood's boat deck. A large fire."); } else if (z === 'bow') { s.oil = 1; s.flood += .08; say('Bismarck is hit in the bow. She trails oil.'); } else if (z === 'under') { s.flood += .06; say(`${s.name} is hit below the waterline.`); } else if (z === 'bridge') { s.bridge = .4; say("A shell passes through Prince of Wales's bridge.", 13); } else say(`${s.name} is hit.`);
    }

    /* ---------- the two admirals ---------- */
    brain(side) {
      if (side === this.player || this.script) return; const g = this.group[side], me = this.alive(side), F = this.alive(side === 'gb' ? 'de' : 'gb'); if (!me.length) return; const t = this.t, own = this.S[this.flag[side]].kill ? me[0] : this.S[this.flag[side]], at = k => t >= hm(k), once = (k, fn) => { if (!this.asked[side + k]) { this.asked[side + k] = 1; fn(); } }, turn = (c, hard) => { if (Math.abs(diff(c, g.course)) > 2) this.order(side, { type: 'course', course: c, hard }); };
      if (!F.length) { if (side === 'de') turn(220); return; } const e = F.slice().sort((a, b) => T.flat(own, a).range - T.flat(own, b).range)[0], r = this.rel(own, e), hurt = s => this.stats[s.id].taken.filter(h => this.S[h.by].big).length;
      if (side === 'de') {
        const p = this.plan.de, B = this.S.bismarck; once('0', () => { if (p === 'away') this.after(420, () => turn(262)); });
        if (!this.fireOK.de && !this.flags.letgo) { const first = this.flags.firstAt; if ((this.ch.fire === 'now' && r.range < 25000 && at('05:43')) || (first && first <= t - 118) || r.range < 19800) { this.fireOK.de = true; for (const s of me) s.target = this.lead.gb; } }
        if (p === 'hist' && this.flags.lost_gb && t - this.flags.lost_gb > 400 && this.fireOK.de && diff(e.h, r.bearing) ** 2 < 70 ** 2) { this.fireOK.de = false; this.flags.letgo = 1; }
        if (hurt(B) >= 5 || B.vmax < 21 || this.guns(B) < 4 || (hurt(B) >= 2 && p !== 'pursue' && this.flags.firstAt && t - this.flags.firstAt > 800 && !this.flags.lost_gb)) { once('run', () => { this.order('de', { type: 'away', bias: -20 }); }); if (t % 60 < 1 && r.range < 24000) turn(norm(this.rel(e, own).bearing), 1); return; }
        if (p === 'pursue' && this.flags.lost_gb) { turn(norm(r.bearing + (diff(220, r.bearing) > 0 ? 42 : -42))); }
        else if (p === 'away' && r.range > 17000) { turn(262); } else if (r.range < 12500) { turn(norm(r.bearing + (diff(220, r.bearing) >= 0 ? 115 : -115))); this.flags.bent = 1; }
        else if (this.flags.bent && r.range > 16500) { this.flags.bent = 0; turn(220); } else if (!this.flags.bent) { const under = this.shells.some(q => q.on === 'bismarck' || q.on === 'prinzEugen'); if (!this.wT || t > this.wT) { this.wT = t + 55 + this.rand() * 15; this.wS = under ? (this.wS > 0 ? -1 : this.wS < 0 ? 0 : 1) : 0; turn(220 + this.wS * 8); } } // 220 with small swings that cancel out
      } else {
        const p = this.plan.gb, bis = this.S.bismarck, rb = this.rel(own, bis), rec = this.recorded(); if (this.S.hood.kill || this.flags.lost_gb) { const w = this.flags.lost_gb, s = me[0]; if (this.flags.away_gb) { if (r.range > 28500) once('sm', () => { this.order('gb', { type: 'smoke', on: false }); this.order('gb', { type: 'speed', speed: 26 }); turn(210); }); return; } if (t - w > (p === 'fight' ? 900 : 165) || hurt(s) >= 5 || this.guns(s) < 4) { this.order('gb', { type: 'away', bias: 15 }); } return; }
        if (!this.fireOK.gb && r.range < (p === 'broadside' ? 24500 : 23200)) { this.fireOK.gb = true; this.after(35, () => { this.S.pow.target = 'bismarck'; this.S.pow.fc = null; }); } if (at('05:56') && this.flags.firstAt) once('fix', () => { if (this.rand() < .5) this.S.hood.target = 'bismarck'; });
        if (hurt(own) >= 6 || (this.guns(own) < 3)) { once('run', () => this.order('gb', { type: 'away' })); return; }
        if (p === 'broadside') { if (at('05:37')) once('a', () => turn(280)); if (r.range < 23500) once('b', () => turn(norm(r.bearing - 62))); if (this.asked.gbb && t % 60 < 1) turn(norm(r.bearing - (r.range > 15500 ? 60 : 88))); }
        else if (rec) { if (at('05:37')) once('a', () => turn(280)); if (at('05:48:42')) once('b', () => turn(300)); if (at('05:54:42')) once('c', () => turn(280)); if (at('05:59:42')) once('d', () => turn(260)); if (at('06:02') && t % 45 < 1) turn(norm(rb.bearing - (r.range > 13500 ? 62 : 90))); }
        else if (t % 40 < 1 && at('05:37')) { const cut = r.range > 21000 ? 36 : r.range > 14500 ? 58 : 88, sgn = diff(e.h, r.bearing) >= 0 ? 1 : -1; turn(norm(r.bearing + sgn * cut)); }
      }
    }
    recorded() { // are the Germans still close to where they were in history? If so, the British keep to the recorded orders
      const b = this.S.bismarck, r = this.rec.units[b.id].at(this.t), k = Math.hypot(b.x - r.x, b.y - r.y); if (k > (this.flags.swapped ? 3600 : 1700)) this.flags.offrec = 1; return !this.flags.offrec; }
    captain(s) { // ships left to fight on their own steer to keep every gun in play
      if (s.kill || s.d.shadow || this.script || s.id === this.flag[s.side] || this.group[s.side].form !== 'open' || this.group[s.side].away) return; const e = this.S[s.target] && !this.S[s.target].kill ? this.S[s.target] : this.alive(this.foe(s))[0]; if (!e || this.t % 30 >= 1) return; const r = this.rel(s, e); if (r.range > 26500) { s.course = this.group[s.side].course; return; } const sg = diff(s.course, r.bearing) >= 0 ? 1 : -1, near = r.range < 14500 ? 88 : r.range > 21000 ? 52 : 62; s.course = norm(r.bearing + sg * near); if (this.shells.filter(q => q.on === s.id).length > 2) s.course = norm(s.course + (Math.floor(this.t / 60) % 2 ? 9 : -9)); s.helm = .7;
    }

    /* ---------- moments that ask the player something ---------- */
    ask(id) { if (this.asked['card_' + id]) return; this.asked['card_' + id] = 1; this.ev.push({ e: 'card', id }); }
    initiative() { // captains do not sit under fire forever waiting for a signal
      const P = this.player; if (!P || this.script) return; const t = this.t, F = this.flags; if (P === 'de' && this.ch.fire === 'now' && F.firstAt && !this.fireOK.de && !F.own_de && t > F.firstAt + 8) { F.own_de = 1; for (const s of this.alive('de')) s.target = this.lead.gb; this.fireOK.de = true; this.say('good', 'Under your standing order, both ships have opened fire on the leading British ship.'); } if (!this.fireOK[P] && !F['own_' + P] && this.first && this.first !== P && t - F.firstAt > (P === 'de' ? 170 : 75)) { F['own_' + P] = 1; for (const s of this.alive(P)) if (!s.target || P === 'de') s.target = this.lead[P === 'de' ? 'gb' : 'de']; this.fireOK[P] = true; this.say('warn', 'No order has come, so the captains have opened fire on their own.'); this.note('Gave no order to fire. The captains opened fire on their own.'); }
      if (P === 'gb' && this.known.gb && !F.powShift && !this.S.bismarck.kill) { F.powShift = 1; const w = this.alive('gb').find(s => s.id !== this.flag.gb); if (w && w.target !== 'bismarck') this.after(25, () => { if (!w.kill && w.target !== 'bismarck') { w.target = 'bismarck'; w.fc = null; this.say('report', `${w.name} has shifted her fire to Bismarck on her own judgment.`); } }); const f = this.S[this.flag.gb]; if (f.target !== 'bismarck') this.after(6, () => this.ask('shift')); }
    }
    moments() {
      this.initiative(); if (!this.player || this.script) return; const t = this.t, P = this.player, e = this.near(P), me = this.S[this.flag[P]]; if (!e) return; const r = T.flat(me, e).range;
      if (P === 'gb') { if (t >= hm('05:36:40')) this.ask('sight'); if (t >= hm('05:49') || r < 25500) this.ask('which'); if (this.fireOK.gb === false && r < 23600) this.ask('open'); if (this.flags.fired_bismarck || (r < 20800 && this.flags.firstAt)) this.ask('arcs'); if (this.flags.lost_gb && t > this.flags.lost_gb + 12) this.ask('lost'); if (this.flags.lost_de && t > this.flags.lost_de + 12) this.ask('sunkde'); }
      else { if (t >= hm('05:43')) this.ask('ships'); if (this.flags.firstAt && !this.fireOK.de && this.first === 'gb' && t > this.flags.firstAt + 14) this.ask('fire'); if (this.flags.lost_gb && t > this.flags.lost_gb + 14) this.ask('won'); }
    }
    choose(id, k) {
      const P = this.player, O = o => this.order(P, o), N = x => this.note(x);
      if (id === 'sight') { if (k === 0) { N('Ran in fast, on 280°.'); O({ type: 'course', course: 280 }); } if (k === 1) { N('Closed on a shallower angle, to keep every gun in play.'); O({ type: 'course', course: 252 }); } if (k === 2) { N('Held off and shadowed.'); O({ type: 'course', course: 222 }); } }
      if (id === 'which') { const o = this.lead.de === 'bismarck' ? 'prinzEugen' : 'bismarck'; if (k === 0) O({ type: 'target', id: this.lead.de }); if (k === 1) O({ type: 'target', id: o }); if (k === 2) { O({ type: 'target', id: this.lead.de, by: this.flag.gb }); const s = this.alive('gb').find(q => q.id !== this.flag.gb); if (s) O({ type: 'target', id: o, by: s.id }); } }
      if (id === 'shift') { if (k === 0) O({ type: 'target', id: 'bismarck' }); else N('Kept firing at the wrong ship.'); }
      if (id === 'open') { if (k === 0) O({ type: 'fire', on: true }); else N('Held fire to get closer.'); }
      if (id === 'arcs') { const e = this.near('gb'), b = this.rel(this.S[this.flag.gb], e).bearing; if (k === 0) { N('Turned at once to bring the after turrets into play.'); O({ type: 'course', course: norm(b - 62) }); } if (k === 1) { N('Turned by stages, 20° at a time.'); O({ type: 'course', course: norm(this.group.gb.course - 20) }); this.after(300, () => { if (!this.S[this.flag.gb].kill && !this.flags.lost_gb && !this.group.gb.away) O({ type: 'course', course: norm(this.group.gb.course - 20) }); }); } if (k === 2) N('Kept running in, bows on.'); }
      if (id === 'lost') { if (k === 0) O({ type: 'away', bias: 15 }); if (k === 1) N('Fought on alone.'); if (k === 2) { N('Opened the range and shadowed.'); O({ type: 'away', bias: -35, smoke: false }); this.flags.shadow = 1; } }
      if (id === 'sunkde') { if (k === 0) N('Went after the remaining German ship.'); if (k === 1) O({ type: 'away' }); }
      if (id === 'ships') { if (k === 0) { N('Accepted battle and held 220°.'); } if (k === 1) { N('Turned away to avoid battle.'); O({ type: 'course', course: 262 }); this.group.de.avoid = 1; } if (k === 2) { N('Turned toward the enemy.'); O({ type: 'course', course: 195 }); } }
      if (id === 'fire') { const go = s => { for (const q of this.alive('de')) q.target = s; O({ type: 'fire', on: true }); }; if (k === 0) go(this.lead.gb); if (k === 1) { N('Waited two minutes before replying.'); this.after(105, () => { if (!this.fireOK.de) go(this.lead.gb); }); } if (k === 2) { const L = this.alive('de'); L.forEach((q, i) => q.target = this.pair.gb[q.id === 'bismarck' ? 0 : 1]); O({ type: 'fire', on: true }); N('Each German ship took a different target.'); } }
      if (id === 'won') { if (k === 0) { N('Let the second ship go and held 220° for the Atlantic.'); O({ type: 'course', course: 220 }); this.flags.letgo = 1; } if (k === 1) { N('Turned to finish the second ship.'); O({ type: 'engage' }); this.flags.chase = 1; } }
    }

    /* ---------- one step ---------- */
    step(dt) { let n = Math.max(1, Math.round(dt / STEP)); while (n-- && !this.done) this.tick(STEP); }
    tick(dt) {
      if (this.over && this.t > this.over.t + 1) { this.done = true; return; } this.t += dt; const t = this.t, whole = Math.abs(t % 1) < .01;
      for (let i = 0; i < this.timers.length; i++) if (this.timers[i].t <= t) { const f = this.timers.splice(i--, 1)[0]; f.fn(); }
      if (this.script) this.scripted(); else if (whole) { this.brain('gb'); this.brain('de'); if (this.player && this.group[this.player].auto && t % 40 < 1) this.steerIn(this.player); for (const s of this.ships) this.captain(s); }
      for (const s of this.ships) this.move(s, dt); if (whole) { this.look(); this.moments(); this.identify(); }
      for (const s of this.ships) { if (s.fc) { const tg = this.S[s.fc.id], f = s.fc, k = dt / TUNE.lag; f.ch = norm(f.ch + diff(tg.h, f.ch) * k); f.cv += (tg.v - f.cv) * k; const m = Math.abs(s.w); if (m > .12) { f.e += this.n(TUNE.drift * m * 2 * Math.sqrt(dt)); f.d += this.n(1.6 * m * Math.sqrt(dt)); } } this.gunnery(s, dt); }
      for (let i = 0; i < this.shells.length; i++) if (this.shells[i].t1 <= t) this.land(this.shells.splice(i--, 1)[0]);
      if (whole) this.upkeep(); if (Math.abs(t % 10) < .01) for (const s of this.ships) if (!s.sunk) this.tracks[s.id].push([t, s.x, s.y, s.h]);
      this.judge();
    }
    upkeep() {
      const t = this.t; for (const s of this.ships) { if (s.sunk) continue; if (s.fire > 0) s.fire = Math.max(0, s.fire - (s.fire > .85 ? -.0006 : .0012)); if (s.flood >= 1 && !s.kill) this.founder(s); else if (s.flood > .5 && !s.kill) s.flood += .0004;
        if (s.smoking && t % 5 < 1 && !s.kill) { const a = s.h * RAD; this.smoke.push({ x: s.x - Math.sin(a) * s.L * .4, y: s.y - Math.cos(a) * s.L * .4, r: 60, t }); this.ev.push({ e: 'smoke', ship: s.id }); } }
      const wd = norm(this.wind[0] + 180) * RAD, wv = this.wind[1] * KN; for (const q of this.smoke) { q.x += Math.sin(wd) * wv; q.y += Math.cos(wd) * wv; q.r = Math.min(330, q.r + 2.2); } this.smoke = this.smoke.filter(q => t - q.t < TUNE.smokeLife);
    }
    identify() {
      const t = this.t; if (t % 20 > .5) return; if (!this.known.gb && this.flags.firstAt && t > this.flags.firstAt + 95) { const r = T.flat(this.S[this.flag.gb], this.S.bismarck).range; if (this.flags.fired_bismarck ? t > this.flags.fired_bismarck + 60 : this.rand() < clamp((27000 - r) / 30000, .04, .4)) { this.known.gb = true; const B = this.lead.de === 'bismarck' ? 'leading' : 'second'; this.say('report', `Identified: the ${B} ship is Bismarck. The other is a cruiser.`, 'gb'); } }
      if (!this.known.de && this.flags.fired_hood && t > this.flags.fired_hood + 40) { this.known.de = true; this.say('report', `Identified: Hood ${this.lead.gb === 'hood' ? 'leading' : 'astern'}, with a new battleship of the King George V class.`, 'de'); }
      if (!this.flags.warned && t >= this.t0 + 1080 && this.player === 'gb' && !this.known.gb && this.fireOK.gb) { this.flags.warned = 1; this.say('report', 'From Prince of Wales: her gunnery officer thinks the second ship is Bismarck.'.replace('second', this.lead.de === 'bismarck' ? 'leading' : 'second'), 'gb'); }
    }
    scripted() {
      const F = this.flags; if (!F.hits) { F.hits = this.B.hits.map(h => ({ h, t: hm(h.t) })); this.known.gb = this.known.de = true; }
      for (const q of F.hits) { if (q.done) continue; const s = this.S[q.h.by], o = this.S[q.h.on], R = T.flat(s, o).range, tof = lerpT(s.gun.table, R, 1); if (this.t >= q.t - tof) { q.done = 1; const p = this.rec.units[o.id].at(q.t), b = T.flat(s, p), ux = Math.sin(b.bearing * RAD), uy = Math.cos(b.bearing * RAD); this.shells.push({ id: ++this.sid, from: s.id, on: o.id, g: s.gun, t0: this.t, t1: q.t, sx: s.x, sy: s.y, ex: p.x, ey: p.y, ux, uy, R: b.range, fall: lerpT(s.gun.table, b.range, 2), forced: q.h.zone }); } }
      const sw = (id, to, at) => { if (this.t >= hm(at) && this.S[id].target !== to) { this.S[id].target = to; this.S[id].fc = null; } }; sw('pow', 'bismarck', '05:52:40'); if (this.t < hm('05:57:20')) sw('prinzEugen', 'hood', '05:54'); else sw('prinzEugen', 'pow', '05:57:20'); if (!this.S.hood.kill) sw('bismarck', 'hood', '05:54');
      if (this.t >= hm('06:03:30') && !F.sm) { F.sm = 1; this.S.pow.smoking = true; }
    }

    /* ---------- the end ---------- */
    judge() {
      if (this.over) return; const t = this.t, GB = this.alive('gb'), DE = this.alive('de'); if (this.script) { if (t >= hm(this.B.end)) this.finish('de', 'history'); return; } if (Math.abs(t % 1) > .01) return;
      const lone = !GB.length ? 'de' : !DE.length ? 'gb' : null; if (lone) { if (!this.flags.endAt) this.flags.endAt = t + 45; if (t >= this.flags.endAt) this.finish(lone, 'sunk'); return; }
      const r = Math.min(...GB.map(a => Math.min(...DE.map(b => T.flat(a, b).range)))), quiet = t - this.lastFire, fought = this.flags.firstAt; if (fought && r > 26000 && quiet > 60) this.finish(null, 'range'); else if (fought && quiet > 130 && t > this.flags.firstAt + 260) this.finish(null, 'quiet'); else if (!fought && t > hm('06:12') && r > 26000) this.finish(null, 'nofight'); else if (t > hm('06:35')) this.finish(null, 'time');
    }
    quit() { this.finish(null, 'quit'); }
    finish(w, why) { if (this.over) return; this.over = { t: this.t, why }; const R = this.B.end_ ? null : this.result(w, why); Object.assign(this.over, R); this.ev.push({ e: 'end' }); }
    heavy(id) { return this.stats[id].taken.filter(h => this.S[h.by].big).length; }
    result() { // who gained what they came for
      const b = this.S.bismarck, p = this.S.prinzEugen, h = this.S.hood, w = this.S.pow, hb = this.heavy('bismarck'), crippled = !b.kill && (b.vmax < 22 || this.guns(b) < 5 || b.flood > .4), hurt = !b.kill && (b.oil || b.flood >= .12 || hb >= 3), gl = [h, w].filter(s => s.kill).length; let win, grade, why;
      if (b.kill) { win = 'gb'; grade = gl === 2 ? 'costly' : 'decisive'; } else if (crippled) { win = gl === 2 ? 'de' : 'gb'; grade = gl ? 'costly' : 'clear'; } else if (gl === 2) { win = 'de'; grade = 'decisive'; } else if (gl === 1) { win = 'de'; grade = hurt ? 'tactical' : 'clear'; } else if (p.kill) { win = 'gb'; grade = 'clear'; } else if (hurt) { win = 'gb'; grade = 'marginal'; } else if (this.flags.firstAt) { win = 'de'; grade = 'marginal'; } else { win = null; grade = 'slipped'; }
      return { win, grade, hurt, crippled };
    }
  }
  SeaSim.STEP = STEP; SeaSim.TUNE = TUNE; SeaSim.lerpT = lerpT; if (typeof module !== 'undefined') module.exports = SeaSim; G.SeaSim = SeaSim;
})(typeof window !== 'undefined' ? window : globalThis);
