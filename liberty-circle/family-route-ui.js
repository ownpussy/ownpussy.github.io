/* Family member pins, route options, saved plans, printable sheet, and map grid. */
(function () {
  'use strict';
  const R = typeof FamilyRoute !== 'undefined' ? FamilyRoute : null;
  if (!R || typeof FAM === 'undefined') return;

  const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
  const COLORS = {
    main: '#3dff9a',
    back: '#ffb000',
    mix: '#34d8ff',
    alpr: '#ff7ad9',
    cams: '#c9a0ff'
  };
  const LABELS = {
    main: 'Main',
    back: 'Back roads',
    mix: 'Mix',
    alpr: 'Avoid plate readers',
    cams: 'Avoid other cameras'
  };

  const state = { routes: [], plan: null, cams: [], grid: false, cell: '0.1mi', origin: null };

  function storeGet(k, d) { try { return A.st.get(k, d); } catch (e) { return d; } }
  function storeSet(k, v) { try { A.st.set(k, v); } catch (e) {} }

  function members() {
    return (FAM.visible() || []).filter(a => isFinite(a.lat) && isFinite(a.lon));
  }

  async function geocodeCache(addr) {
    const key = String(addr || '').trim().toLowerCase();
    if (!key) return null;
    const bag = storeGet('famgeo', {}) || {};
    if (bag[key]) return bag[key];
    const p = await FAM.geocode(addr);
    bag[key] = { lat: p.lat, lon: p.lon, t: Date.now() };
    storeSet('famgeo', bag);
    return bag[key];
  }

  async function ensureCoords(a) {
    if (isFinite(a.lat) && isFinite(a.lon) && (a.lat || a.lon)) return a;
    if (!a.addr) return null;
    const p = await geocodeCache(a.addr);
    if (!p) return null;
    a.lat = p.lat; a.lon = p.lon;
    return a;
  }

  function homePoint() {
    const mine = Object.values(FAM.my() || {}).filter(a => a && !a.del);
    const home = mine.find(a => /home/i.test(a.label || '')) || mine[0];
    if (home && isFinite(home.lat)) return { lat: home.lat, lon: home.lon, name: home.label || 'Home', src: 'home' };
    const fix = (typeof LOC !== 'undefined' && LOC.last && LOC.last()) || (typeof Map_ !== 'undefined' && Map_.fix);
    if (fix && isFinite(fix.lat)) return { lat: fix.lat, lon: fix.lon, name: 'Current location', src: 'gps' };
    return null;
  }

  async function valhalla(from, to, extra) {
    const body = Object.assign({
      locations: [{ lat: from.lat, lon: from.lon }, { lat: to.lat, lon: to.lon }],
      costing: 'auto',
      units: 'miles',
      directions_options: { units: 'miles' }
    }, extra || {});
    const res = await fetch(VALHALLA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error('Route service HTTP ' + res.status);
    const j = await res.json();
    const leg = j.trip && j.trip.legs && j.trip.legs[0];
    if (!leg || !leg.shape) throw new Error('No route returned');
    return {
      line: R.decodeShape(leg.shape, 6),
      mi: j.trip.summary.length,
      min: j.trip.summary.time / 60,
      turns: (leg.maneuvers || []).map(m => m.instruction).filter(Boolean)
    };
  }

  function bbox(line) {
    let s = 90, w = 180, n = -90, e = -180;
    for (const p of line) { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); }
    return [s - 0.01, w - 0.01, n + 0.01, e + 0.01];
  }

  async function loadCams(line) {
    const [s, w, n, e] = bbox(line);
    const q = '[out:json][timeout:25];(node["man_made"="surveillance"](' + s + ',' + w + ',' + n + ',' + e + ');way["man_made"="surveillance"](' + s + ',' + w + ',' + n + ',' + e + '););out center tags;';
    const cams = [];
    try {
      const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: q, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (res.ok) {
        const j = await res.json();
        for (const el of j.elements || []) {
          const lat = el.lat != null ? el.lat : el.center && el.center.lat;
          const lon = el.lon != null ? el.lon : el.center && el.center.lon;
          if (!isFinite(lat) || !isFinite(lon)) continue;
          cams.push({ lat, lon, alpr: R.isAlpr(el.tags), src: 'osm' });
        }
      }
    } catch (err) {}
    try {
      if (typeof CAMS !== 'undefined' && CAMS.all) {
        for (const c of CAMS.all()) cams.push({ lat: c.lat, lon: c.lon, alpr: false, src: 'dot' });
      }
    } catch (err) {}
    state.cams = cams;
    return cams;
  }

  function boxes(cams, line) {
    const near = R.camerasNear(line, cams, 80).slice(0, 12);
    return near.map(c => {
      const d = 0.00022;
      return [[c.lon - d, c.lat - d], [c.lon + d, c.lat - d], [c.lon + d, c.lat + d], [c.lon - d, c.lat + d], [c.lon - d, c.lat - d]];
    });
  }

  async function buildRoutes(from, to) {
    const main = await valhalla(from, to, { costing_options: { auto: { use_highways: 1 } } });
    const back = await valhalla(from, to, { costing_options: { auto: { use_highways: 0 } } });
    const mix = await valhalla(from, to, { costing_options: { auto: { shortest: true } } });
    const cams = await loadCams(main.line);
    const alpr = cams.filter(c => c.alpr);
    const other = cams.filter(c => !c.alpr);
    let avoidAlpr = main, avoidCams = main;
    const alprBoxes = boxes(alpr, main.line);
    const otherBoxes = boxes(other, main.line);
    try { if (alprBoxes.length) avoidAlpr = await valhalla(from, to, { exclude_polygons: alprBoxes }); } catch (e) { avoidAlpr = main; }
    try { if (otherBoxes.length) avoidCams = await valhalla(from, to, { exclude_polygons: otherBoxes }); } catch (e) { avoidCams = main; }
    const pack = { main, back, mix, alpr: avoidAlpr, cams: avoidCams };
    state.routes = Object.keys(pack).map(k => {
      const rt = pack[k];
      const hit = R.camerasNear(rt.line, cams, 50);
      return { id: k, name: LABELS[k], color: COLORS[k], line: rt.line, mi: rt.mi, min: rt.min, turns: rt.turns, cams: hit.length, alpr: hit.filter(c => c.alpr).length };
    });
    return state.routes;
  }

  function draw(ctx) {
    if (state.grid) drawGrid(ctx);
    for (const a of members()) {
      const [x, y] = toS(a.lat, a.lon);
      if (x < -20 || y < -20 || x > Map_.w + 20 || y > Map_.h + 20) continue;
      ctx.fillStyle = '#ffd24a'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); ctx.stroke();
      ctx.font = 'bold 12px sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.8)';
      const label = (a.who && a.who !== 'You' ? a.who + ' · ' : '') + (a.label || 'Address');
      ctx.strokeText(label, x + 10, y - 8); ctx.fillStyle = '#fff'; ctx.fillText(label, x + 10, y - 8);
    }
    for (const rt of state.routes) {
      if (!rt.line || rt.line.length < 2) continue;
      ctx.beginPath();
      rt.line.forEach((p, i) => { const [x, y] = toS(p[0], p[1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.strokeStyle = rt.color; ctx.lineWidth = 4; ctx.stroke();
    }
  }

  function drawGrid(ctx) {
    const cell = R.cellMeters(state.cell);
    const [la0, lo0] = fromS(0, Map_.h), [la1, lo1] = fromS(Map_.w, 0);
    const south = Math.min(la0, la1), north = Math.max(la0, la1), west = Math.min(lo0, lo1), east = Math.max(lo0, lo1);
    if (!state.origin) state.origin = { lat: south, lon: west };
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.fillStyle = '#fff'; ctx.font = 'bold 12px sans-serif'; ctx.lineWidth = 1.2;
    const max = 40;
    const rowPx = Math.abs(toS(state.origin.lat + cell / 111320, west)[1] - toS(state.origin.lat, west)[1]);
    const colPx = Math.abs(toS(south, state.origin.lon + cell / (111320 * Math.cos(state.origin.lat * Math.PI / 180)))[0] - toS(south, state.origin.lon)[0]);
    for (let i = 0; i < max; i++) {
      const lat = state.origin.lat + (i * cell) / 111320;
      if (lat > north + 0.01) break;
      const y = toS(lat, west)[1];
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(Map_.w, y); ctx.stroke();
      if (rowPx >= 16) ctx.fillText(String(i + 1), 4, y - 3);
    }
    for (let i = 0; i < max; i++) {
      const lon = state.origin.lon + (i * cell) / (111320 * Math.cos(state.origin.lat * Math.PI / 180));
      if (lon > east + 0.01) break;
      const x = toS(south, lon)[0];
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, Map_.h); ctx.stroke();
      if (colPx >= 16) ctx.fillText(R.colLabel(i), x + 3, 14);
    }
    ctx.restore();
  }

  function destinations() {
    const home = homePoint();
    return members().map((a, i) => ({ a, i })).filter(({ a }) => !home || Math.abs(a.lat - home.lat) > 0.0002 || Math.abs(a.lon - home.lon) > 0.0002);
  }

  function sheet() {
    const list = destinations();
    const from = homePoint();
    UI.open({
      id: 'famroute', title: 'Family routes', full: true,
      html: `<p class="sm">Pick who you are going to. Each route shows time, distance, and cameras along the way.</p>
        <label class="sub">Start from<select id="fr-from" style="width:100%">
          <option value="home">Saved home address</option>
          <option value="gps">Where I am now</option>
        </select></label>
        <label class="sub">Family member<select id="fr-to" style="width:100%">${list.map(({ a, i }) => `<option value="${i}">${esc((a.who && a.who !== 'You' ? a.who + ' · ' : '') + (a.label || 'Address'))}</option>`).join('')}</select></label>
        <label class="sub">Notes<input id="fr-note" maxlength="160" style="width:100%" placeholder="Meet at the north door"></label>
        <div class="row"><button type="button" class="pri" id="fr-go">Find routes</button></div>
        <div class="row"><button type="button" id="fr-more">More</button></div>
        <div id="fr-out">${routeHtml()}</div>
        ${list.length ? '' : '<p class="sm">Add another family address first. Your home address is the start, not the destination.</p>'}
        ${from ? '' : '<p class="sm">Save a home address or turn on location before making routes.</p>'}`
    });
  }

  function routeHtml() {
    if (!state.routes.length) return '';
    return state.routes.map(rt => `<div class="card2" style="border-color:${rt.color}"><b style="color:${rt.color}">${esc(rt.name)}</b>
      <div class="sm">${rt.mi.toFixed(1)} mi · ${Math.round(rt.min)} min · ${rt.cams} camera${rt.cams === 1 ? '' : 's'} nearby${rt.alpr ? ' · ' + rt.alpr + ' plate reader' + (rt.alpr === 1 ? '' : 's') : ''}</div></div>`).join('');
  }

  function planHtml() {
    const plan = state.plan || {};
    let img = '';
    try {
      const bc = document.getElementById('bc'), oc = document.getElementById('oc');
      if (bc && oc) {
        const c = document.createElement('canvas'); c.width = bc.width; c.height = bc.height;
        const ctx = c.getContext('2d'); ctx.drawImage(bc, 0, 0); ctx.drawImage(oc, 0, 0);
        img = c.toDataURL('image/png');
      }
    } catch (e) {}
    const turns = (state.routes[0] && state.routes[0].turns) || [];
    const rallies = (typeof PL !== 'undefined' && PL.d && PL.d.rally) || [];
    return `<h3>${esc(plan.toName || 'Family route')}</h3>
      <p>From ${esc(plan.fromName || '')} to ${esc(plan.toName || '')}</p>
      ${plan.note ? '<p>Notes: ' + esc(plan.note) + '</p>' : ''}
      ${img ? '<img src="' + img + '" alt="Map with routes and grid" style="max-width:100%">' : ''}
      <h3>Route options</h3><ul>${state.routes.map(rt => `<li><b>${esc(rt.name)}</b>: ${rt.mi.toFixed(1)} mi, ${Math.round(rt.min)} min, ${rt.cams} cameras within 50 m</li>`).join('')}</ul>
      <h3>Turns for Main</h3><ol>${turns.map(t => '<li>' + esc(t) + '</li>').join('')}</ol>
      <h3>Rally points</h3><ul>${rallies.map(r => '<li>' + esc(r.name || 'Rally') + '</li>').join('') || '<li>None saved</li>'}</ul>
      <h3>Member</h3><p>${esc(plan.toName || '')}${plan.toAddr ? ' · ' + esc(plan.toAddr) : ''}</p>
      <p>Grid: ${state.grid ? esc(state.cell) + ' cells, A1 at the south-west of the view when the grid was turned on' : 'off'}.</p>`;
  }

  document.addEventListener('click', async e => {
    if (e.target && e.target.id === 'fr-open') { sheet(); return; }
    if (e.target && e.target.id === 'fr-more') {
      UI.open({ id: 'frmore', title: 'More', html: '<div class="row"><button type="button" id="fr-save">Save this trip</button><button type="button" id="fr-pdf">Save PDF</button><button type="button" id="grid-tog">Turn grid on or off</button></div><label class="sub">Grid size<select id="grid-cell" style="width:100%"><option value="100ft">100 ft</option><option value="0.1mi" selected>0.1 mi</option><option value="0.5mi">0.5 mi</option><option value="1mi">1 mi</option></select></label>' });
      return;
    }
    if (e.target && e.target.id === 'fr-go') {
      const list = members();
      const to = list[+document.getElementById('fr-to').value];
      const mode = document.getElementById('fr-from').value;
      let from = homePoint();
      if (mode === 'gps') {
        const fix = (LOC.last && LOC.last()) || Map_.fix;
        from = fix ? { lat: fix.lat, lon: fix.lon, name: 'Current location' } : null;
      }
      if (!from || !to) { toast('Need a start point and a family address'); return; }
      const btn = e.target; btn.disabled = true;
      try {
        await ensureCoords(to);
        await buildRoutes(from, to);
        state.plan = { fromName: from.name, toName: (to.who && to.who !== 'You' ? to.who + ' · ' : '') + (to.label || 'Address'), toAddr: to.addr || '', note: (document.getElementById('fr-note') || {}).value || '', routes: state.routes.map(r => ({ id: r.id, name: r.name, mi: r.mi, min: r.min, cams: r.cams })) };
        const out = document.getElementById('fr-out'); if (out) out.innerHTML = routeHtml();
        showTab('map');
        if (state.routes[0]) setView(to.lat, to.lon, 11);
        Map_.forceOv = true;
        toast('Route options are on the map');
      } catch (err) { toast(err.message || 'Could not make routes'); }
      btn.disabled = false;
      return;
    }
    if (e.target && e.target.id === 'fr-save') {
      if (!state.plan) { toast('Make route options first'); return; }
      const note = document.getElementById('fr-note');
      if (note) state.plan.note = note.value || '';
      const all = storeGet('famrouteplans', []) || [];
      all.unshift(Object.assign({ t: Date.now() }, state.plan));
      storeSet('famrouteplans', all.slice(0, 12));
      toast('Route plan saved on this phone');
      return;
    }
    if (e.target && e.target.id === 'fr-pdf') {
      if (!state.routes.length) { toast('Make route options first'); return; }
      if (!state.grid) { state.grid = true; state.origin = null; }
      Map_.forceOv = true;
      try { drawOverlay(); } catch (err) {}
      await PRT.out('Family route plan', planHtml(), { priv: true });
      return;
    }
    if (e.target && e.target.id === 'grid-tog') {
      state.grid = !state.grid;
      if (state.grid) {
        const [la0, lo0] = fromS(0, Map_.h), [la1, lo1] = fromS(Map_.w, 0);
        state.origin = { lat: Math.min(la0, la1), lon: Math.min(lo0, lo1) };
      }
      Map_.forceOv = true;
      e.target.classList.toggle('on', state.grid);
      return;
    }
    const pin = e.target.closest && e.target.closest('[data-fr-pin]');
    if (pin) {
      const a = members()[+pin.dataset.frPin];
      if (!a) return;
      for (const id of [...UI.ovs.keys()]) UI._rm(id);
      showTab('map'); setView(a.lat, a.lon, 14);
    }
  });

  document.addEventListener('change', e => {
    if (e.target && e.target.id === 'grid-cell') { state.cell = e.target.value; Map_.forceOv = true; }
  });

  const prevDraw = drawOverlay;
  drawOverlay = function () { prevDraw(); try { draw(Map_.oc.getContext('2d')); } catch (e) {} };

  const prevTap = onMapTap;
  onMapTap = function (x, y) {
    if (state.grid && state.origin && !(window.TRIP && TRIP.pick)) {
      const [lat, lon] = fromS(x, y);
      toast('Grid ' + R.gridRef(lat, lon, state.origin, R.cellMeters(state.cell)));
    }
    return prevTap(x, y);
  };

  if (typeof FAM !== 'undefined' && FAM.list) {
    const prevList = FAM.list.bind(FAM);
    FAM.list = function () {
      prevList();
      const box = document.querySelector('#addrs .ob') || document.getElementById('addrs');
      if (!box) return;
      members().forEach((a, i) => {
        const row = [...box.querySelectorAll('.ad-row')].find(r => (r.textContent || '').indexOf(a.label) >= 0);
        if (row && !row.querySelector('[data-fr-pin]')) row.insertAdjacentHTML('beforeend', `<button type="button" class="link" data-fr-pin="${i}">Map</button>`);
      });
    };
  }

  window.FAMROUTE = { state, sheet, buildRoutes, members };
})();
