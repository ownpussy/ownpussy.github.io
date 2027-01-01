/* Plans: one place for trips. Plain labels, one main button, extras under More. */
(function () {
  'use strict';
  const P = typeof TripPlan !== 'undefined' ? TripPlan : null;
  const R = typeof FamilyRoute !== 'undefined' ? FamilyRoute : null;
  if (!P) return;

  const ROUTE_COLOR = {
    Main: '#3dff9a',
    'Back roads': '#ffb000',
    Mix: '#34d8ff',
    'Alt 1': '#34d8ff',
    'Alt 2': '#ffb000',
    'Avoid plate readers': '#ff7ad9',
    'Avoid other cameras': '#c9a0ff'
  };
  const DRIVE = [
    ['main', 'Main'],
    ['back', 'Back roads'],
    ['mix', 'Mix'],
    ['alpr', 'Avoid plate readers'],
    ['cams', 'Avoid other cameras']
  ];

  const ui = { sub: '', radar: true, tick: 0, watch: 0, here: null, moreFor: '', underlay: 'street' };
  const tiles = new Map();
  const buildings = { key: '', rings: [], loading: false };

  function plans() { try { return A.st.get('tripplans', []) || []; } catch (e) { return []; } }
  function savePlans(list) { A.st.set('tripplans', list.slice(0, 20)); }
  function curId() { try { return A.st.get('tripplancur', ''); } catch (e) { return ''; } }
  function current() { return plans().find(p => p.id === curId()) || null; }
  function put(plan) {
    const list = plans().filter(p => p.id !== plan.id);
    list.unshift(plan);
    savePlans(list);
    A.st.set('tripplancur', plan.id);
  }
  function seen(key) { try { return !!A.st.get(key, false); } catch (e) { return false; } }
  function mark(key) { try { A.st.set(key, true); } catch (e) {} }
  function help(key, text) {
    if (seen(key)) return '';
    return `<p class="sm" id="${key}">${esc(text)}</p>`;
  }
  function homePoint() {
    const mine = typeof FAM !== 'undefined' ? Object.values(FAM.my() || {}).filter(a => a && !a.del) : [];
    const home = mine.find(a => /home/i.test(a.label || '')) || mine[0];
    if (home && isFinite(home.lat)) return { lat: +home.lat, lon: +home.lon, name: home.label || 'Home' };
    if (A.home) return { lat: A.home[0], lon: A.home[1], name: 'Home' };
    return null;
  }
  function gpsPoint() {
    const f = (typeof LOC !== 'undefined' && LOC.last && LOC.last()) || Map_.fix || ui.here;
    if (f && isFinite(f.lat)) return { lat: f.lat, lon: f.lon, name: 'Where I am now' };
    return null;
  }
  function stopById(plan, id) { return (plan.stops || []).find(s => s.id === id); }
  function colorOf(label) { return ROUTE_COLOR[label] || '#3dff9a'; }
  function legColor(i) { return P.LEG_COLORS[i % P.LEG_COLORS.length]; }

  function renameNav() {
    if (typeof TITLES !== 'undefined') TITLES.plan = 'Plans';
    const tab = TABS.find(t => t[0] === 'plan');
    if (tab) tab[1] = 'Plans';
    const btn = document.querySelector('#nav button[data-tab="plan"] span');
    if (btn) btn.textContent = 'Plans';
    const nav = document.querySelector('#nav button[data-tab="plan"]');
    if (nav) nav.setAttribute('aria-label', 'Plans');
    if (A.ui && A.ui.tab === 'plan') { const t = document.getElementById('ttl'); if (t) t.textContent = 'Plans'; }
  }

  function plansHome() {
    const list = plans();
    return `<div class="in" id="plans-home">
      <h2>Trips</h2>
      ${help('planshelp', 'A plan is a trip with stops, in order. Open Plans any time to find it again.')}
      <div class="row"><button type="button" class="pri" id="plan-new">New plan</button></div>
      ${list.length ? list.map(p => `<button type="button" class="plan-row" data-plan-open="${esc(p.id)}"><b>${esc(p.name)}</b><small>${(p.stops || []).length} stops</small></button>`).join('') : '<p class="sm">No trips saved yet.</p>'}
      <h2>Family</h2>
      <p class="sm">See a family address on the map, or get driving choices to that person.</p>
      <div class="row"><button type="button" id="plan-family">Go to a family member</button></div>
      <h2>Emergency plan</h2>
      <div class="row"><button type="button" id="plan-emergency">Open emergency plan</button></div>
    </div>`;
  }

  function renderPlans() {
    renameNav();
    const el = document.getElementById('t-plan');
    if (!el) return;
    if (ui.sub === 'emergency') {
      if (typeof renderPlan === 'function') renderPlan();
      el.insertAdjacentHTML('afterbegin', '<div class="in"><button type="button" id="plan-back">Back to trips</button></div>');
      const pri = el.querySelector('button.pri');
      if (pri) pri.classList.remove('pri');
      return;
    }
    el.innerHTML = plansHome();
  }

  function editorHtml(plan) {
    const stops = plan.stops || [];
    return `<p class="sm">Name the trip, then add stops in order. The last stop is where you are going.</p>
      <label class="sub">Plan name<input id="plan-name" maxlength="40" value="${esc(plan.name)}" style="width:100%"></label>
      <h3>Stops</h3>
      ${stops.map((s, i) => `<div class="plan-stop"><b>${i + 1}. ${esc(s.name)}</b><small>${esc(s.kind === 'start' ? 'Start' : s.kind === 'dest' ? 'Destination' : 'Stop')}</small></div>`).join('') || '<p class="sm">No stops yet.</p>'}
      <label class="sub">Start<select id="plan-start" style="width:100%"><option value="home">Home</option><option value="gps">Where I am now</option></select></label>
      <div class="row"><button type="button" id="plan-set-start">Use this start</button></div>
      <label class="sub">Add a stop<input id="plan-stop-q" maxlength="80" placeholder="Parking garage or address" style="width:100%"></label>
      <div class="row"><button type="button" id="plan-add-stop">Add stop</button><button type="button" id="plan-park">Find parking near the end</button></div>
      <div id="plan-park-list"></div>
      <label class="sub">Destination<input id="plan-dest-q" maxlength="80" placeholder="Mini golf" style="width:100%"></label>
      <div class="row"><button type="button" id="plan-set-dest">Set destination</button></div>
      <div class="row"><button type="button" class="pri" id="plan-build">Find routes</button></div>
      <div class="row"><button type="button" id="plan-more-edit">More</button></div>`;
  }

  function openEditor(plan) {
    put(plan);
    UI.open({ id: 'planedit', title: 'New plan', full: true, html: editorHtml(plan) });
  }

  function planScreen(plan) {
    const eta = P.planEta(plan);
    const run = plan.run;
    const legIndex = run ? run.leg : 0;
    const left = run && ui.here ? P.liveRemain(plan, ui.here, legIndex) : null;
    const elapsed = run && run.started ? (Date.now() - run.started) / 1000 : 0;
    return `<div id="plan-screen">
      ${help('planrunhelp', 'Start follows the route you picked. The rings show how far things are from you.')}
      <p class="sm">${(plan.stops || []).map(s => esc(s.name)).join(' → ')}</p>
      <div class="plan-times">
        <div><small>Time for this trip</small><b id="plan-eta">${esc(P.fmtDur(eta.totalSec))}</b></div>
        <div><small>Time so far</small><b id="plan-elapsed">${run ? esc(P.fmtDur(elapsed)) : 'Not started'}</b></div>
        <div><small>Time left</small><b id="plan-left">${left ? esc(P.fmtDur(left.seconds)) : esc(P.fmtDur(eta.totalSec))}</b></div>
        <div><small>Distance left</small><b id="plan-dist">${left ? fmtDist(left.meters) : fmtDist(eta.totalM)}</b></div>
      </div>
      ${eta.legs.map((leg, i) => `<div class="plan-leg" style="border-color:${legColor(i)}"><b style="color:${legColor(i)}">Leg ${i + 1}</b> · ${leg.mode === 'walk' ? 'Walk' : 'Drive'} · <span style="color:${colorOf(leg.label)}">${esc(leg.label || 'No route yet')}</span><br><small>${esc(P.fmtDur(leg.seconds))} · ${fmtDist(leg.meters)}</small></div>`).join('')}
      ${run ? `<div class="row"><button type="button" id="plan-view">${ui.radar ? 'Show map' : 'Show around me'}</button><button type="button" id="plan-underlay">${ui.underlay === 'sat' ? 'Satellite' : 'Street map'}</button></div>
        <canvas id="plan-radar" width="320" height="320" aria-label="Around me"></canvas>
        <p class="xs dim" id="plan-radar-attr">${ui.underlay === 'sat' ? 'USGS imagery' : 'USGS street map'} · buildings © OpenStreetMap contributors</p>
        <div id="plan-blips" class="sm"></div>` : ''}
      <div class="row">${run ? '<button type="button" class="pri" id="plan-stop">Stop</button>' : '<button type="button" class="pri" id="plan-startgo">Start plan</button>'}</div>
      <h3>Share my location</h3>
      <p class="sm">Only people you invite can see this trip. Sharing stays off until you turn it on.</p>
      <div class="chips" id="plan-durs">${[['1h', '1 hour'], ['2h', '2 hours'], ['8h', '8 hours'], ['stop', 'Until I stop']].map(([k, n]) => `<button type="button" data-plan-dur="${k}">${n}</button>`).join('')}</div>
      <div class="row"><button type="button" id="plan-share">Share my location</button></div>
      <div class="row"><button type="button" id="plan-more">More</button></div>
      ${(plan.history || []).length ? '<h3>Past trips</h3>' + plan.history.map(h => `<p class="sm">${esc(new Date(h.t).toLocaleString())}: ${h.legs.map(l => 'Leg ' + l.leg + ' planned ' + P.fmtDur(l.plannedSec) + ', actual ' + P.fmtDur(l.actualSec)).join('; ')}</p>`).join('') : ''}
    </div>`;
  }

  function fmtDist(m) {
    if (!isFinite(m)) return '—';
    if (m < 1000) return Math.round(m) + ' m';
    return (m / 1609.344).toFixed(1) + ' mi';
  }

  function openPlan(plan) {
    put(plan);
    mark('planshelp');
    UI.open({ id: 'planrun', title: plan.name, full: true, html: planScreen(plan) });
    if (plan.run) { drawRadar(plan); startClock(); }
  }

  function moreSheet(plan) {
    const legs = plan.legs || [];
    UI.open({ id: 'planmore', title: 'More', full: true, html: `
      <p class="sm">Other routes, the map grid, and a printable copy.</p>
      ${legs.map((leg, i) => `<h3 style="color:${legColor(i)}">Leg ${i + 1} · ${leg.mode === 'walk' ? 'Walk' : 'Drive'}</h3>
        ${(leg.routes || []).map((r, n) => `<button type="button" class="plan-row" data-plan-route="${i}:${n}"><b style="color:${colorOf(r.label)}">${esc(r.label)}</b><small>${esc(P.fmtDur(P.routeSeconds(r, leg.mode)))} · ${fmtDist(r.meters || 0)}</small></button>`).join('') || '<p class="sm">Find routes first.</p>'}
        <div class="row"><button type="button" data-plan-fail="${i}">If this route fails</button></div>
        ${(leg.points || []).map(pt => `<div class="sm">${esc(pt.kind === 'rally' ? 'Meet here' : pt.kind === 'strong' ? 'Safe place' : 'Narrow spot')}: ${esc(pt.name)}</div>`).join('')}`).join('')}
      <h3>Map grid</h3>
      <div class="row"><button type="button" id="plan-grid">Turn grid on or off</button></div>
      <label class="sub">Grid size<select id="plan-grid-size" style="width:100%"><option value="100ft">100 ft</option><option value="0.1mi">0.1 mi</option><option value="0.5mi">0.5 mi</option><option value="1mi">1 mi</option></select></label>
      <h3>Print</h3>
      <div class="row"><button type="button" id="plan-pdf">Save PDF</button></div>
      <h3>This plan</h3>
      <div class="row"><button type="button" id="plan-rename">Rename</button><button type="button" id="plan-dup">Duplicate</button><button type="button" id="plan-del">Delete</button></div>
    `});
  }

  async function geocode(q) {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('Search failed');
    const j = await r.json();
    if (!j[0]) throw new Error('No match for that place');
    return { lat: +j[0].lat, lon: +j[0].lon, name: (j[0].display_name || q).split(',')[0] };
  }

  function toLine(line) {
    return (line || []).map(p => Array.isArray(p) ? { lat: p[0], lon: p[1] } : p);
  }

  async function driveRoutes(from, to) {
    if (!window.FAMROUTE || !FAMROUTE.buildRoutes) throw new Error('Driving routes are not ready');
    const raw = await FAMROUTE.buildRoutes(from, to);
    const names = { main: 'Main', back: 'Back roads', mix: 'Mix', alpr: 'Avoid plate readers', cams: 'Avoid other cameras' };
    return raw.map(rt => ({
      label: names[rt.id] || rt.name,
      line: toLine(rt.line),
      meters: Math.round((rt.mi || 0) * 1609.344),
      seconds: Math.round((rt.min || 0) * 60),
      cams: rt.cams || 0,
      turns: rt.turns || []
    }));
  }

  async function walkRoutes(from, to) {
    const body = { locations: [{ lat: from.lat, lon: from.lon }, { lat: to.lat, lon: to.lon }], costing: 'pedestrian', alternates: 2, units: 'kilometers' };
    const labels = ['Main', 'Alt 1', 'Alt 2'];
    try {
      const res = await fetch('https://valhalla1.openstreetmap.de/route', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error('walk');
      const j = await res.json();
      const trips = [j.trip].concat((j.alternates || []).map(a => a.trip)).filter(Boolean);
      const routes = trips.slice(0, 3).map((trip, i) => {
        const leg = trip.legs[0];
        const line = R.decodeShape(leg.shape, 6).map(p => ({ lat: p[0], lon: p[1] }));
        return { label: labels[i], line, meters: Math.round(trip.summary.length * 1000), seconds: Math.round(trip.summary.time), turns: (leg.maneuvers || []).map(m => m.instruction) };
      });
      if (routes.length) {
        while (routes.length < 3 && typeof TripKit !== 'undefined') {
          const extra = TripKit.buildAlternates(from, to, routes.map(r => ({ line: r.line, source: 'route' })));
          extra.forEach(r => { if (routes.length < 3 && !routes.some(x => x.label === r.label)) routes.push({ label: labels[routes.length], line: r.line, meters: r.meters, seconds: Math.round(r.meters / P.WALK_MPS), turns: [] }); });
          break;
        }
        return routes;
      }
    } catch (e) {}
    if (typeof TripKit === 'undefined') throw new Error('Walking routes failed');
    return TripKit.buildAlternates(from, to, []).map(r => ({ label: r.label, line: r.line, meters: r.meters, seconds: Math.round(r.meters / P.WALK_MPS), turns: [] }));
  }

  function legPoints(leg) {
    const routes = (leg.routes || []).map(r => ({ label: r.label, line: r.line }));
    const points = [];
    if (typeof TripKit !== 'undefined') {
      TripKit.rallySuggestions(routes).forEach(p => points.push({ kind: 'rally', name: 'Meet on ' + p.route, lat: p.lat, lon: p.lon }));
      TripKit.convergePoints(routes, 40).forEach(p => points.push({ kind: 'choke', name: 'Narrow spot', lat: p.lat, lon: p.lon }));
    }
    return points;
  }

  async function strongNear(stop) {
    try {
      const q = '[out:json][timeout:20];node(around:500,' + stop.lat + ',' + stop.lon + ')[amenity~"^(police|hospital|fire_station|pharmacy)$"];out 6;';
      const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: q });
      if (!r.ok) return [];
      const j = await r.json();
      return (j.elements || []).map(el => ({ kind: 'strong', name: (el.tags && (el.tags.name || el.tags.amenity)) || 'Safe place', lat: el.lat, lon: el.lon }));
    } catch (e) { return []; }
  }

  async function buildPlan(plan) {
    P.syncLegs(plan);
    if ((plan.stops || []).length < 2) throw new Error('Add a start and a destination');
    for (let i = 0; i < plan.legs.length; i++) {
      const leg = plan.legs[i];
      const from = stopById(plan, leg.fromId), to = stopById(plan, leg.toId);
      leg.routes = leg.mode === 'walk' ? await walkRoutes(from, to) : await driveRoutes(from, to);
      leg.active = 0;
      leg.points = legPoints(leg).concat(await strongNear(to));
    }
    put(plan);
    if (window.FAMROUTE) FAMROUTE.state.routes = [];
    Map_.forceOv = true;
  }

  function drawPlan(ctx) {
    const plan = current();
    if (!plan) return;
    (plan.legs || []).forEach((leg, i) => {
      const route = P.chosen(leg);
      if (!route || !route.line || route.line.length < 2) return;
      ctx.beginPath();
      route.line.forEach((p, n) => { const [x, y] = toS(p.lat, p.lon); n ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.strokeStyle = legColor(i);
      ctx.lineWidth = 5;
      ctx.stroke();
    });
    (plan.stops || []).forEach((s, i) => {
      const [x, y] = toS(s.lat, s.lon);
      ctx.fillStyle = i === 0 ? '#ffffff' : i === plan.stops.length - 1 ? '#ff5d5d' : legColor(Math.max(0, i - 1));
      ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 12px sans-serif'; ctx.fillText(s.name, x + 10, y - 8);
    });
  }

  function sharingPeople() {
    const out = [];
    const seen = new Set();
    const add = p => {
      if (!p || !isFinite(p.lat) || !isFinite(p.lon)) return;
      const key = (p.name || '') + ':' + p.lat.toFixed(4) + ':' + p.lon.toFixed(4);
      if (seen.has(key)) return;
      seen.add(key);
      out.push(p);
    };
    try { Object.values((typeof CH !== 'undefined' && CH.live) || {}).forEach(add); } catch (e) {}
    try { Object.values((window.TRIP && TRIP.peers) || {}).forEach(add); } catch (e) {}
    return out;
  }

  function tileUrl(kind, z, x, y) {
    const layer = kind === 'sat' ? 'USGSImageryOnly' : 'USGSTopo';
    return 'https://basemap.nationalmap.gov/arcgis/rest/services/' + layer + '/MapServer/tile/' + z + '/' + y + '/' + x;
  }

  function loadTile(url) {
    if (tiles.has(url)) return tiles.get(url);
    const img = new Image();
    img.decoding = 'async';
    tiles.set(url, img);
    img.onload = () => { const plan = current(); if (plan && plan.run) drawRadar(plan); };
    img.src = url;
    return img;
  }

  function lonX(lon, z) { return (lon + 180) / 360 * Math.pow(2, z); }
  function latY(lat, z) {
    const s = Math.sin(lat * Math.PI / 180);
    return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * Math.pow(2, z);
  }

  function drawUnderlay(ctx, me, range, size) {
    const radius = size / 2 - 8;
    const mpp = range / radius;
    let z = Math.round(Math.log2(156543.03392 * Math.cos(me.lat * Math.PI / 180) / mpp));
    z = Math.max(3, Math.min(16, z));
    const scale = (156543.03392 * Math.cos(me.lat * Math.PI / 180) / Math.pow(2, z)) / mpp;
    const cx = lonX(me.lon, z), cy = latY(me.lat, z);
    const span = Math.ceil((radius / (256 * scale)) + 1);
    ctx.save();
    ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - 1, 0, 7); ctx.clip();
    if (ui.underlay !== 'sat') ctx.filter = 'invert(1) hue-rotate(180deg) saturate(.4) brightness(.95) contrast(1.08)';
    for (let x = Math.floor(cx) - span; x <= Math.floor(cx) + span; x++) {
      for (let y = Math.floor(cy) - span; y <= Math.floor(cy) + span; y++) {
        const img = loadTile(tileUrl(ui.underlay, z, x, y));
        if (!img.complete || !img.naturalWidth) continue;
        const px = size / 2 + (x - cx) * 256 * scale;
        const py = size / 2 + (y - cy) * 256 * scale;
        ctx.drawImage(img, px, py, 256 * scale + 0.5, 256 * scale + 0.5);
      }
    }
    ctx.restore();
  }

  async function loadBuildings(me, range) {
    const key = me.lat.toFixed(3) + ',' + me.lon.toFixed(3) + ',' + Math.round(range);
    if (buildings.key === key || buildings.loading) return;
    buildings.loading = true;
    try {
      const cache = await caches.open('liberty-circle:radar-buildings');
      const hit = await cache.match(key);
      let json = hit ? await hit.json() : null;
      if (!json) {
        const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: P.buildingQuery(me.lat, me.lon, range), credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!res.ok) throw new Error('buildings');
        json = await res.json();
        await cache.put(key, new Response(JSON.stringify(json), { headers: { 'content-type': 'application/json' } }));
      }
      buildings.key = key;
      buildings.rings = P.parseBuildings(json);
      const plan = current();
      if (plan && plan.run) drawRadar(plan);
    } catch (e) {}
    buildings.loading = false;
  }

  function drawRadar(plan) {
    const c = document.getElementById('plan-radar');
    if (!c || !ui.radar) { if (c) c.hidden = true; return; }
    c.hidden = false;
    const ctx = c.getContext('2d');
    const size = c.width;
    ctx.fillStyle = '#07140e'; ctx.fillRect(0, 0, size, size);
    const me = ui.here || gpsPoint() || (plan.stops[0] ? { lat: plan.stops[0].lat, lon: plan.stops[0].lon } : null);
    if (!me) return;
    const leg = plan.legs[plan.run ? plan.run.leg : 0];
    const next = leg ? stopById(plan, leg.toId) : plan.stops[plan.stops.length - 1];
    const rally = leg && (leg.points || []).find(p => p.kind === 'rally');
    const peers = sharingPeople();
    let range = 400;
    [next, rally].concat(peers).forEach(p => { if (p) range = Math.max(range, P.havM(me, p) * 1.15); });
    drawUnderlay(ctx, me, range, size);
    loadBuildings(me, range);
    ctx.save();
    ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - 1, 0, 7); ctx.clip();
    ctx.strokeStyle = ui.underlay === 'sat' ? 'rgba(255,255,255,.85)' : 'rgba(20,40,30,.8)';
    ctx.fillStyle = ui.underlay === 'sat' ? 'rgba(255,255,255,.18)' : 'rgba(255,255,255,.28)';
    ctx.lineWidth = 1;
    buildings.rings.forEach(ring => {
      ctx.beginPath();
      ring.forEach((p, i) => { const s = P.radarLocal(me, p, range, size); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); });
      ctx.closePath(); ctx.fill(); ctx.stroke();
    });
    ctx.restore();
    ctx.strokeStyle = 'rgba(61,255,154,.85)'; ctx.fillStyle = '#fff'; ctx.font = '12px sans-serif';
    [0.33, 0.66, 1].forEach(f => {
      ctx.beginPath(); ctx.arc(size / 2, size / 2, (size / 2 - 8) * f, 0, 7); ctx.stroke();
      ctx.fillText(fmtDist(range * f), size / 2 + 6, size / 2 - (size / 2 - 8) * f + 12);
    });
    ctx.fillStyle = '#fff'; ctx.fillText('N', size / 2 - 4, 16);
    ctx.fillStyle = '#3dff9a'; ctx.beginPath(); ctx.arc(size / 2, size / 2, 6, 0, 7); ctx.fill();
    const blip = (p, color, label) => {
      if (!p) return;
      const s = P.radarLocal(me, p, range, size);
      const x = Math.max(10, Math.min(size - 10, s.x));
      const y = Math.max(14, Math.min(size - 10, s.y));
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.7)';
      ctx.strokeText(label, Math.min(x + 8, size - 90), y - 6);
      ctx.fillStyle = '#fff'; ctx.fillText(label, Math.min(x + 8, size - 90), y - 6);
    };
    blip(next, '#ff5d5d', next ? next.name : 'Next');
    blip(rally, '#34d8ff', 'Meet');
    peers.forEach(p => blip(p, '#d46bff', (p.name || 'Person') + ' · ' + fmtDist(P.havM(me, p)) + ' · ' + Math.round(P.bearing(me, p)) + '°'));
    const box = document.getElementById('plan-blips');
    if (box) {
      box.innerHTML = peers.map(p => `<div>${esc(p.name || 'Person')} · ${fmtDist(P.havM(me, p))} · ${Math.round(P.bearing(me, p))}°</div>`).join('')
        + (next ? `<div>Next: ${esc(next.name)} · ${fmtDist(P.havM(me, next))}</div>` : '')
        + (rally ? `<div>Meet: ${esc(rally.name)} · ${fmtDist(P.havM(me, rally))}</div>` : '');
    }
    const attr = document.getElementById('plan-radar-attr');
    if (attr) attr.textContent = (ui.underlay === 'sat' ? 'USGS imagery' : 'USGS street map') + ' · buildings © OpenStreetMap contributors';
  }

  function startClock() {
    clearInterval(ui.tick);
    ui.tick = setInterval(() => {
      const plan = current();
      if (!plan || !plan.run || !document.getElementById('plan-screen')) return;
      const elapsed = (Date.now() - plan.run.started) / 1000;
      const left = ui.here ? P.liveRemain(plan, ui.here, plan.run.leg) : P.planEta(plan);
      const set = (id, text) => { const n = document.getElementById(id); if (n) n.textContent = text; };
      set('plan-elapsed', P.fmtDur(elapsed));
      set('plan-left', P.fmtDur(left.seconds != null ? left.seconds : left.totalSec));
      set('plan-dist', fmtDist(left.meters != null ? left.meters : left.totalM));
      drawRadar(plan);
    }, 1000);
  }

  function onPos(pos) {
    ui.here = { lat: pos.coords.latitude, lon: pos.coords.longitude };
    const plan = current();
    if (!plan || !plan.run) return;
    const leg = plan.legs[plan.run.leg];
    const dest = leg && stopById(plan, leg.toId);
    if (dest && P.havM(ui.here, dest) < 45) {
      const now = Date.now();
      plan.run.actual[plan.run.leg] = (now - plan.run.legStarted) / 1000;
      if (plan.run.leg >= plan.legs.length - 1) {
        plan.history = plan.history || [];
        plan.history.unshift({ t: now, legs: P.arrivalSummary(plan, plan.run.actual) });
        plan.run = null;
        put(plan);
        stopTrack();
        toast('You arrived. Times are saved on this plan.');
        openPlan(plan);
        return;
      }
      plan.run.leg += 1;
      plan.run.legStarted = now;
      put(plan);
      toast('Next leg');
    }
    drawRadar(plan);
    Map_.forceOv = true;
  }

  function startTrack(plan) {
    plan.run = { started: Date.now(), leg: 0, legStarted: Date.now(), actual: [] };
    put(plan);
    mark('planrunhelp');
    if (navigator.geolocation) ui.watch = navigator.geolocation.watchPosition(onPos, () => {}, { enableHighAccuracy: true, maximumAge: 2000 });
    openPlan(plan);
  }
  function stopTrack() {
    if (ui.watch && navigator.geolocation) navigator.geolocation.clearWatch(ui.watch);
    ui.watch = 0;
    clearInterval(ui.tick);
  }

  function pdfHtml(plan) {
    let img = '';
    try {
      if (window.FAMROUTE) { FAMROUTE.state.grid = true; FAMROUTE.state.origin = null; }
      Map_.forceOv = true;
      drawOverlay();
      const bc = document.getElementById('bc'), oc = document.getElementById('oc');
      if (bc && oc) {
        const c = document.createElement('canvas'); c.width = bc.width; c.height = bc.height;
        const ctx = c.getContext('2d'); ctx.drawImage(bc, 0, 0); ctx.drawImage(oc, 0, 0);
        img = c.toDataURL('image/png');
      }
    } catch (e) {}
    const eta = P.planEta(plan);
    return `<h3>${esc(plan.name)}</h3>
      <p>${(plan.stops || []).map(s => esc(s.name)).join(' → ')}</p>
      ${img ? '<img src="' + img + '" alt="Map with the trip and grid" style="max-width:100%">' : ''}
      <p>Time for this trip: ${esc(P.fmtDur(eta.totalSec))}</p>
      ${eta.legs.map((leg, i) => `<h3>Leg ${i + 1} · ${leg.mode === 'walk' ? 'Walk' : 'Drive'} · ${esc(leg.label)}</h3>
        <p>${esc(P.fmtDur(leg.seconds))} · ${fmtDist(leg.meters)}</p>
        <ol>${((P.chosen(plan.legs[i]) || {}).turns || []).map(t => '<li>' + esc(t) + '</li>').join('')}</ol>
        <ul>${(plan.legs[i].points || []).map(pt => '<li>' + esc(pt.name) + '</li>').join('')}</ul>`).join('')}`;
  }

  async function sharePlan(dur) {
    const plan = current();
    if (!plan || !window.TRIP) { toast('Open a plan first'); return; }
    const dest = plan.stops[plan.stops.length - 1];
    const mid = plan.stops[1] || dest;
    if (!dest) { toast('Add a destination first'); return; }
    const trips = A.st.get('trips', []) || [];
    let trip = trips.find(t => t.id === plan.id) || { id: plan.id, name: plan.name, points: [], routes: [], end: 0 };
    trip.target = { lat: dest.lat, lon: dest.lon, name: dest.name };
    trip.parking = { lat: mid.lat, lon: mid.lon, name: mid.name };
    trip.plan = plan;
    const ms = { '1h': 3600e3, '2h': 7200e3, '8h': 28800e3, stop: 12 * 3600e3 }[dur || 'stop'];
    trip.end = Date.now() + ms;
    A.st.set('trips', [trip].concat(trips.filter(t => t.id !== trip.id)).slice(0, 20));
    A.st.set('tripcur', trip.id);
    await TRIP.startShare();
  }

  document.addEventListener('click', async e => {
    const t = e.target.closest && e.target.closest('button, [data-plan-open]');
    if (!t) return;
    try {
      if (t.id === 'plan-new') {
        const plan = P.blankPlan('Mini golf plan');
        openEditor(plan);
      } else if (t.dataset.planOpen) {
        const plan = plans().find(p => p.id === t.dataset.planOpen);
        if (plan) openPlan(plan);
      } else if (t.id === 'plan-family') {
        if (window.FAMROUTE) FAMROUTE.sheet();
      } else if (t.id === 'plan-emergency') {
        ui.sub = 'emergency'; renderPlans();
      } else if (t.id === 'plan-back') {
        ui.sub = ''; renderPlans();
      } else if (t.id === 'plan-set-start') {
        const plan = current(); if (!plan) return;
        const mode = document.getElementById('plan-start').value;
        const pt = mode === 'gps' ? gpsPoint() : homePoint();
        if (!pt) { toast(mode === 'gps' ? 'Turn on location first' : 'Save a home address first'); return; }
        plan.stops = plan.stops.filter(s => s.kind !== 'start');
        plan.stops.unshift({ id: 'start', kind: 'start', name: pt.name, lat: pt.lat, lon: pt.lon });
        P.syncLegs(plan); put(plan); openEditor(plan);
      } else if (t.id === 'plan-add-stop' || t.id === 'plan-set-dest') {
        const plan = current(); if (!plan) return;
        const q = document.getElementById(t.id === 'plan-set-dest' ? 'plan-dest-q' : 'plan-stop-q').value.trim();
        if (!q) { toast('Type a place'); return; }
        t.disabled = true;
        const hit = await geocode(q);
        if (t.id === 'plan-set-dest') plan.stops = plan.stops.filter(s => s.kind !== 'dest').concat([{ id: 'dest', kind: 'dest', name: hit.name, lat: hit.lat, lon: hit.lon }]);
        else {
          const dest = plan.stops.filter(s => s.kind === 'dest');
          plan.stops = plan.stops.filter(s => s.kind !== 'dest').concat([{ id: 'm' + Date.now().toString(36), kind: 'stop', name: hit.name, lat: hit.lat, lon: hit.lon }], dest);
        }
        P.syncLegs(plan); put(plan); openEditor(plan);
      } else if (t.id === 'plan-park') {
        const plan = current();
        const dest = plan && plan.stops.find(s => s.kind === 'dest');
        if (!dest) { toast('Set the destination first'); return; }
        t.disabled = true;
        const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: P.parkingQuery(dest.lat, dest.lon, 800) });
        const rows = P.parseParking(await r.json());
        const box = document.getElementById('plan-park-list');
        if (box) box.innerHTML = rows.slice(0, 6).map((p, i) => `<button type="button" class="plan-row" data-park="${i}" data-lat="${p.lat}" data-lon="${p.lon}" data-name="${esc(p.name)}"><b>${esc(p.name)}</b><small>${p.parking === 'underground' ? 'Underground' : 'Parking garage'}</small></button>`).join('') || '<p class="sm">No parking garage found nearby.</p>';
        t.disabled = false;
      } else if (t.dataset.park != null) {
        const plan = current(); if (!plan) return;
        const dest = plan.stops.filter(s => s.kind === 'dest');
        plan.stops = plan.stops.filter(s => s.kind !== 'dest' && s.kind !== 'stop').concat([{ id: 'park', kind: 'stop', name: t.dataset.name, lat: +t.dataset.lat, lon: +t.dataset.lon }], dest);
        P.syncLegs(plan); put(plan); openEditor(plan);
      } else if (t.id === 'plan-build') {
        const plan = current(); if (!plan) return;
        const name = document.getElementById('plan-name');
        if (name) plan.name = name.value.slice(0, 40) || plan.name;
        t.disabled = true;
        await buildPlan(plan);
        UI._rm('planedit');
        openPlan(plan);
        showTab('map');
        const mid = plan.stops[1] || plan.stops[0];
        if (mid) setView(mid.lat, mid.lon, 14);
      } else if (t.id === 'plan-more' || t.id === 'plan-more-edit') {
        const plan = current(); if (plan) moreSheet(plan);
      } else if (t.id === 'plan-startgo') {
        const plan = current(); if (plan) startTrack(plan);
      } else if (t.id === 'plan-stop') {
        const plan = current(); if (plan) { plan.run = null; put(plan); stopTrack(); openPlan(plan); }
      } else if (t.id === 'plan-underlay') {
        ui.underlay = ui.underlay === 'sat' ? 'street' : 'sat';
        t.textContent = ui.underlay === 'sat' ? 'Satellite' : 'Street map';
        const plan = current();
        if (plan) drawRadar(plan);
      } else if (t.id === 'plan-view') {
        ui.radar = !ui.radar;
        const plan = current();
        if (!ui.radar) { UI._rm('planrun'); showTab('map'); }
        else if (plan) openPlan(plan);
      } else if (t.dataset.planDur) {
        ui.shareDur = t.dataset.planDur;
        document.querySelectorAll('[data-plan-dur]').forEach(b => b.classList.toggle('on', b === t));
      } else if (t.id === 'plan-share') {
        await sharePlan(ui.shareDur || '1h');
      } else if (t.dataset.planRoute) {
        const [li, ri] = t.dataset.planRoute.split(':').map(Number);
        const plan = current();
        plan.legs[li].active = ri;
        put(plan);
        moreSheet(plan);
        toast('Time updated');
      } else if (t.dataset.planFail != null) {
        const plan = current();
        P.failRoute(plan.legs[+t.dataset.planFail]);
        put(plan);
        moreSheet(plan);
        toast('Switched route. Time updated.');
      } else if (t.id === 'plan-grid') {
        if (window.FAMROUTE) {
          FAMROUTE.state.grid = !FAMROUTE.state.grid;
          FAMROUTE.state.origin = null;
          Map_.forceOv = true;
          toast(FAMROUTE.state.grid ? 'Grid on' : 'Grid off');
        }
      } else if (t.id === 'plan-pdf') {
        const plan = current();
        if (plan) await PRT.out(plan.name, pdfHtml(plan), { priv: true });
      } else if (t.id === 'plan-rename') {
        const plan = current();
        const name = prompt('New name', plan.name);
        if (name) { plan.name = name.slice(0, 40); put(plan); moreSheet(plan); }
      } else if (t.id === 'plan-dup') {
        const copy = P.duplicatePlan(current());
        put(copy); UI._rm('planmore'); openPlan(copy);
      } else if (t.id === 'plan-del') {
        const plan = current();
        if (plan && await UI.confirm('Delete this plan?', { ok: 'Delete', danger: true })) {
          savePlans(plans().filter(p => p.id !== plan.id));
          UI._rm('planmore'); UI._rm('planrun'); renderPlans();
        }
      }
    } catch (err) { t.disabled = false; toast(err.message || 'Could not finish that'); }
  });

  document.addEventListener('change', e => {
    if (e.target && e.target.id === 'plan-grid-size' && window.FAMROUTE) {
      FAMROUTE.state.cell = e.target.value;
      Map_.forceOv = true;
    }
  });

  const prevRender = RENDER.plan;
  RENDER.plan = function () { renderPlans(); };
  window.__renderEmergencyPlan = prevRender;

  const prevDraw = drawOverlay;
  drawOverlay = function () { prevDraw(); try { drawPlan(Map_.oc.getContext('2d')); } catch (e) {} };

  const prevTb = toolbarRender;
  toolbarRender = function () {
    prevTb();
    const bar = document.getElementById('maptools');
    if (!bar) return;
    bar.querySelectorAll('[data-trip="open"], #grid-tog, #grid-cell').forEach(n => n.remove());
  };

  const prevFF = FF.render.bind(FF);
  FF.render = function () {
    prevFF();
    const card = document.getElementById('fr-card');
    if (card) card.remove();
  };

  const style = document.createElement('style');
  style.textContent = '#plans-home .plan-row,.plan-row{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;width:100%;min-height:56px;margin:.4rem 0;text-align:left}#plans-home button,#plan-screen button,#planedit button,#planmore button,#plan-durs button{min-height:48px}#plan-radar{width:100%;max-width:320px;display:block;margin:.6rem auto;border-radius:50%}#plan-radar[hidden]{display:none}.plan-times{display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin:.6rem 0}.plan-times div,.plan-leg,.plan-stop{border:1px solid var(--line);border-radius:12px;padding:.6rem .7rem;margin:.35rem 0}.plan-times small,.plan-leg small,.plan-stop small{display:block;color:var(--dim)}';
  document.head.appendChild(style);

  const prevStart = startApp;
  startApp = async function (res) {
    await prevStart(res);
    renameNav();
    try { toolbarRender(); } catch (e) {}
  };

  window.TRIPPLAN = { plans, current, openPlan, buildPlan, pdfHtml, ui };
})();
