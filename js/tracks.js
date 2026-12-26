/* TRACKS — turns recorded courses, speeds and positions into "where was it at this moment". No drawing in here, so it also runs in Node.
   Sea battles close in (Denmark Strait): meters, x = east, y = north, moved second by second from course and speed.
   Ocean battles (Midway): latitude and longitude, moved between known positions. Distances in nautical miles. */
(function (G) {
  const RAD = Math.PI / 180, KN = 1852 / 3600;
  /* a battle of several days writes "20 10:00" for 10:00 on the 20th, and sets days to its first day so that clocks show the date too */
  let day0 = 0, month = ''; const days = (d, m) => { day0 = d || 0; month = m || ''; };
  const hm = s => { const q = String(s).split(' '), p = q[q.length - 1].split(':').map(Number); return (q.length > 1 ? (+q[0] - day0) * 86400 : 0) + p[0] * 3600 + (p[1] || 0) * 60 + (p[2] || 0); };
  const clock = (t, sec) => { const z = n => String(Math.floor(n)).padStart(2, '0'); if (day0) return `${month} ${day0 + Math.floor(t / 86400)}, ${z(t % 86400 / 3600)}:${z(t % 3600 / 60)}`; return z(t / 3600) + ':' + z(t % 3600 / 60) + (sec ? ':' + z(t % 60) : ''); };
  const norm = a => ((a % 360) + 360) % 360, diff = (a, b) => ((a - b + 540) % 360) - 180;

  /* legs: [{t, course, speed, turn}] with turn in degrees a second. Returns at(t) -> {x, y, heading, speed, leg} */
  function deadReckon(ship, t0, t1) {
    const legs = ship.legs.map(l => Object.assign({}, l, { t: typeof l.t === 'number' ? l.t : hm(l.t) })), P = []; let x = ship.x, y = ship.y, h = legs[0].course, i = 0;
    for (let t = t0; t <= t1; t++) {
      while (i < legs.length - 1 && t >= legs[i + 1].t) i++;
      const L = legs[i], m = L.turn || ship.turn || .5; h = norm(h + Math.max(-m, Math.min(m, diff(L.course, h))));
      P.push({ x, y, heading: h, speed: L.speed, leg: L }); x += Math.sin(h * RAD) * L.speed * KN; y += Math.cos(h * RAD) * L.speed * KN;
    }
    return { t0, t1, at(t) { const k = Math.max(0, Math.min(P.length - 1, t - t0)), a = P[Math.floor(k)], b = P[Math.min(P.length - 1, Math.floor(k) + 1)], f = k - Math.floor(k); return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, heading: a.heading, speed: a.speed, leg: a.leg }; } };
  }
  const flat = (a, b) => { const dx = b.x - a.x, dy = b.y - a.y; return { range: Math.hypot(dx, dy), bearing: norm(Math.atan2(dx, dy) / RAD) }; };

  /* nautical miles and true bearing between [lat, lon] points, and the point a given bearing and distance away */
  const sea = (a, b) => { const c = Math.cos((a[0] + b[0]) / 2 * RAD), dy = (b[0] - a[0]) * 60, dx = (b[1] - a[1]) * 60 * c; return { nm: Math.hypot(dx, dy), bearing: norm(Math.atan2(dx, dy) / RAD) }; };
  const go = (a, bearing, nm) => { const la = a[0] + nm * Math.cos(bearing * RAD) / 60; return [la, a[1] + nm * Math.sin(bearing * RAD) / 60 / Math.cos((a[0] + la) / 2 * RAD)]; };

  /* path: [{t, at:[lat,lon], kind, src}] */
  function route(path) {
    const P = path.map(p => Object.assign({}, p, { t: typeof p.t === 'number' ? p.t : hm(p.t) }));
    return { pts: P, t0: P[0].t, t1: P[P.length - 1].t, at(t) {
      if (t <= P[0].t) return { at: P[0].at, heading: P[1] ? sea(P[0].at, P[1].at).bearing : 0, speed: 0, i: 0 };
      for (let i = 0; i < P.length - 1; i++) if (t <= P[i + 1].t) { const a = P[i], b = P[i + 1], f = (t - a.t) / (b.t - a.t), s = sea(a.at, b.at); return { at: [a.at[0] + (b.at[0] - a.at[0]) * f, a.at[1] + (b.at[1] - a.at[1]) * f], heading: s.bearing, speed: s.nm / ((b.t - a.t) / 3600), i }; }
      const z = P[P.length - 1]; return { at: z.at, heading: P.length > 1 ? sea(P[P.length - 2].at, z.at).bearing : 0, speed: 0, i: P.length - 1 };
    } };
  }
  const api = { hm, clock, days, norm, diff, deadReckon, flat, sea, go, route, KN, RAD };
  if (typeof module !== 'undefined') module.exports = api; G.Tracks = api;
})(typeof window !== 'undefined' ? window : globalThis);
/* Builds every track of a battle. Returns {unit id: at(t)} for ships and flights alike, so the chart, the game and the tests all read the same positions. */
(function (G) {
  const T = G.Tracks;
  T.build = function (B) {
    const t0 = T.hm(B.start), t1 = T.hm(B.end), out = { t0, t1, units: {} };
    if (B.unit === 'm') {
      const by = {}; for (const s of B.ships) by[s.id] = s;
      const make = s => { if (out.units[s.id]) return out.units[s.id]; let r;
        if (s.shadow) { const o = make(by[s.shadow.of]), b = s.shadow.bearing * T.RAD; r = { at(t) { const a = o.at(t); return Object.assign({}, a, { x: a.x + Math.sin(b) * s.shadow.range, y: a.y + Math.cos(b) * s.shadow.range }); } }; }
        else { let x = s.x, y = s.y; if (s.station) { const o = by[s.station.of], b = s.station.bearing * T.RAD; x = o.x + Math.sin(b) * s.station.range; y = o.y + Math.cos(b) * s.station.range; } r = T.deadReckon(Object.assign({}, s, { x, y }), t0, t1); }
        return out.units[s.id] = r; };
      B.ships.forEach(make);
    } else for (const u of B.forces.concat(B.flights)) out.units[u.id] = T.route(u.path);
    return out;
  };
})(typeof window !== 'undefined' ? window : globalThis);
