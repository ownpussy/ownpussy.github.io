/* Liberty Circle trip UI: contacts, permissions, Target mode, encrypted live share.
   Loaded after the main app. Uses the encrypted store. Contact cards are never uploaded. */
(function () {
  'use strict';
  const K = typeof TripKit !== 'undefined' ? TripKit : null;
  if (!K) return;

  const COLORS = { Main: '#3dff9a', 'Alt 1': '#34d8ff', 'Alt 2': '#ffb000' };
  const TRIP = {
    pick: null,
    share: null,
    peers: {},
    timer: 0,
    poll: 0,
    around: [],
    strong: []
  };

  function trips() { return (A.st && A.st.get('trips', [])) || []; }
  function saveTrips(list) { A.st.set('trips', list); }
  function current() {
    const id = A.st && A.st.get('tripcur', '');
    return trips().find(t => t.id === id) || trips()[0] || null;
  }
  function put(trip) {
    const list = trips().filter(t => t.id !== trip.id);
    list.unshift(trip);
    saveTrips(list.slice(0, 20));
    A.st.set('tripcur', trip.id);
  }
  function blank() {
    return { id: 't' + Date.now().toString(36), name: 'Denver trip', target: null, parking: null, routes: [], points: [], end: Date.now() + 12 * 3600e3, share: null };
  }
  function here() {
    const f = (typeof LOC !== 'undefined' && LOC.last && LOC.last()) || Map_.fix;
    if (f && isFinite(f.lat)) return { lat: f.lat, lon: f.lon };
    return { lat: Map_.lat, lon: Map_.lon };
  }
  function fmtM(m) { return m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(1) + ' km'; }

  /* ---------- contacts ---------- */
  const CON = {
    canPick() { return !!(navigator.contacts && navigator.contacts.select); },
    buttons(target) {
      const pick = this.canPick() ? `<button type="button" data-trip="pick" data-fill="${target}">Pick from phone contacts</button>` : '';
      return `<div class="row">${pick}<button type="button" data-trip="vcf" data-fill="${target}">Import contact card</button></div>
        <p class="xs dim">The name, phone and email stay on this phone. Nothing is uploaded. On iPhone, open Contacts, share the contact, save the card to Files, then import it here.</p>
        <input type="file" id="trip-vcf" accept=".vcf,text/vcard,text/x-vcard" hidden>`;
    },
    fill(card, target) {
      if (!card) return;
      if (target === 'household') {
        if (!PL.d.people) PL.d.people = [];
        PL.d.people.push({ id: uid(), n: card.name || '', age: '', med: '', medDays: 0, ph: card.tel || '', em: card.email || '' });
        PL.save(); PL.refresh('household');
      } else if (target === 'team') {
        const box = document.getElementById('fo-team');
        if (box) box.insertAdjacentHTML('beforeend', `<div class="row fotm" data-id="${uid()}" data-pk=""><input class="fo-tn" maxlength="40" placeholder="Name" value="${esc(card.name || '')}" style="flex:1"><input class="fo-tr" maxlength="40" placeholder="Role" value="${esc(card.tel || '')}" style="flex:1"><button data-fo="rmrow" aria-label="Remove">✕</button></div>`);
      } else {
        const list = A.st.get('tripcontacts', []) || [];
        list.unshift({ id: uid(), n: card.name || '', ph: card.tel || '', em: card.email || '' });
        A.st.set('tripcontacts', list.slice(0, 40));
        this.redrawContacts();
      }
      toast('Contact filled in on this phone');
    },
    async pick(target) {
      try {
        const props = navigator.contacts.getProperties ? await navigator.contacts.getProperties() : ['name', 'tel', 'email'];
        const want = ['name', 'tel', 'email'].filter(p => props.includes(p));
        const rows = await navigator.contacts.select(want.length ? want : ['name'], { multiple: false });
        const r = rows && rows[0];
        if (!r) return;
        this.fill({ name: (r.name && r.name[0]) || '', tel: (r.tel && r.tel[0]) || '', email: (r.email && r.email[0]) || '' }, target);
      } catch (e) { toast('Contacts were not shared'); }
    },
    async readFile(file, target) {
      const cards = K.parseVCard(await file.text());
      if (!cards.length) { toast('No name, phone or email found in that card'); return; }
      cards.slice(0, 8).forEach(c => this.fill(c, target));
    },
    redrawContacts() {
      const el = document.getElementById('trip-contacts');
      if (el) el.outerHTML = this.card();
    },
    card() {
      const list = (A.st && A.st.get('tripcontacts', [])) || [];
      return `<div class="box" id="trip-contacts"><h3>Family contacts</h3>
        <p class="sm">Save a name, phone and email for someone in the family or group. This stays on this phone.</p>
        ${this.buttons('book')}
        ${list.length ? list.map(c => `<div class="row" style="align-items:center"><span style="flex:1"><b>${esc(c.n || 'Contact')}</b><br><span class="xs dim">${esc([c.ph, c.em].filter(Boolean).join(' · '))}</span></span></div>`).join('') : '<p class="sm dim">No imported contacts yet.</p>'}
      </div>`;
    }
  };

  /* ---------- permissions ---------- */
  const PERM = {
    cam: 'unknown',
    loc: 'unknown',
    ios() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); },
    async refresh() {
      try { if (navigator.permissions && navigator.permissions.query) { const c = await navigator.permissions.query({ name: 'camera' }); this.cam = c.state; } } catch (e) {}
      try { if (navigator.permissions && navigator.permissions.query) { const g = await navigator.permissions.query({ name: 'geolocation' }); this.loc = g.state; } } catch (e) {}
    },
    label(s) { return s === 'granted' ? 'Allowed' : s === 'denied' ? 'Denied' : s === 'prompt' ? 'Not asked yet' : 'Unknown until you tap Allow'; },
    html() {
      const ios = this.ios();
      return `<div class="box" id="perm-card"><h3>Permissions</h3>
        <p class="sm">Camera is used only on this phone, for the horizon view and scanning. Precise location is used for the map, Target mode and trip sharing. Nothing is shared until you turn sharing on.</p>
        <div class="row"><button type="button" class="pri" data-trip="cam">Allow camera</button><span class="sm" id="perm-cam">${esc(this.label(this.cam))}</span></div>
        <div class="row"><button type="button" class="pri" data-trip="loc">Allow precise location</button><span class="sm" id="perm-loc">${esc(this.label(this.loc))}</span></div>
        ${ios ? `<p class="sm">If iPhone says denied: open <b>Settings → Safari → Location</b> or <b>Camera</b> and allow this site. If Liberty Circle is on the Home Screen, open <b>Settings → Liberty Circle</b> (or Settings → Privacy) and allow Location and Camera. Then come back and tap Allow again.</p>` : `<p class="sm dim">If the browser blocked it, use the lock icon in the address bar and allow Camera and Location.</p>`}
      </div>`;
    },
    async askCam() {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        s.getTracks().forEach(t => t.stop());
        this.cam = 'granted';
      } catch (e) { this.cam = e && e.name === 'NotAllowedError' ? 'denied' : 'unknown'; }
      this.paint();
    },
    askLoc() {
      if (!navigator.geolocation) { this.loc = 'denied'; this.paint(); return; }
      navigator.geolocation.getCurrentPosition(() => { this.loc = 'granted'; this.paint(); }, () => { this.loc = 'denied'; this.paint(); }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    },
    paint() {
      const c = document.getElementById('perm-cam'), l = document.getElementById('perm-loc');
      if (c) c.textContent = this.label(this.cam);
      if (l) l.textContent = this.label(this.loc);
    },
    async sheet() { await this.refresh(); UI.open({ id: 'perms', title: 'Permissions', html: this.html() }); },
    async maybeOnboard() {
      if (!A.st || A.st.get('permseen', false)) return;
      A.st.set('permseen', true);
      await this.sheet();
    }
  };

  /* ---------- target mode ---------- */
  async function geocode(q) {
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent(q);
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('search failed');
    const j = await r.json();
    if (!j[0]) throw new Error('No match');
    return { lat: +j[0].lat, lon: +j[0].lon, name: j[0].display_name };
  }

  async function routeTrip(trip) {
    if (!trip.parking || !trip.target) return;
    let routed = [];
    try {
      if (navigator.onLine) {
        const r = await fetch(K.osrmUrl(trip.parking, trip.target));
        if (r.ok) routed = K.routesFromOsrm(await r.json());
      }
    } catch (e) { routed = []; }
    trip.routes = K.buildAlternates(trip.parking, trip.target, routed);
    trip.active = 0;
    const rallies = K.rallySuggestions(trip.routes);
    const chokes = K.convergePoints(trip.routes, 40);
    trip.points = (trip.points || []).filter(p => !p.auto);
    trip.points.push(...rallies.map(p => Object.assign({ id: uid(), auto: 1 }, p)));
    trip.points.push(...chokes.map(p => Object.assign({ id: uid() }, p)));
    put(trip);
    Map_.forceOv = true;
  }

  async function overpass(lat, lon, radius, extra) {
    const q = `[out:json][timeout:20];(
      node(around:${radius},${lat},${lon})[amenity~"^(police|hospital|fire_station|pharmacy|parking)$"];
      node(around:${radius},${lat},${lon})[railway=station];
      node(around:${radius},${lat},${lon})[public_transport=station];
      node(around:${radius},${lat},${lon})[amenity~"^(cafe|restaurant|bank|townhall|library)$"];
      ${extra || ''}
    );out center 40;`;
    const hosts = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
    let last = null;
    for (const h of hosts) {
      try {
        const r = await fetch(h, { method: 'POST', body: q, headers: { 'Content-Type': 'text/plain' } });
        if (!r.ok) throw new Error('overpass');
        const j = await r.json();
        return (j.elements || []).map(el => ({
          name: (el.tags && (el.tags.name || el.tags.amenity || el.tags.railway || el.tags.public_transport)) || 'Place',
          kind: (el.tags && (el.tags.amenity || el.tags.railway || el.tags.public_transport)) || 'place',
          lat: el.lat || (el.center && el.center.lat),
          lon: el.lon || (el.center && el.center.lon)
        })).filter(p => isFinite(p.lat));
      } catch (e) { last = e; }
    }
    throw last || new Error('Places lookup failed');
  }

  function kindLabel(k) {
    return ({ police: 'Police', hospital: 'Hospital', fire_station: 'Fire station', pharmacy: 'Pharmacy', parking: 'Parking', station: 'Transit', cafe: 'Cafe', restaurant: 'Restaurant', bank: 'Bank', townhall: 'Public office', library: 'Library' })[k] || k;
  }

  TRIP.sheet = function () {
    const t = current() || blank();
    if (!current()) put(t);
    const routes = t.routes || [];
    UI.open({ id: 'trip', title: 'Target', full: true, html: `
      <p class="sm">Plan a walk from parking to a place. Routes are for trip planning. Check the street yourself.</p>
      <label class="sub">Trip name<input id="trip-name" maxlength="40" value="${esc(t.name)}" style="width:100%"></label>
      <label class="sub">Target address<input id="trip-tq" maxlength="120" placeholder="e.g. Union Station, Denver" style="width:100%"></label>
      <div class="row"><button data-trip="search" data-which="target">Search target</button><button data-trip="tap" data-which="target">Tap target on map</button></div>
      <p class="sm">${t.target ? 'Target: <b>' + esc(t.target.name || 'Pinned') + '</b>' : 'No target yet.'}</p>
      <label class="sub">Parking address<input id="trip-pq" maxlength="120" placeholder="Parking spot" style="width:100%"></label>
      <div class="row"><button data-trip="search" data-which="parking">Search parking</button><button data-trip="tap" data-which="parking">Tap parking on map</button></div>
      <p class="sm">${t.parking ? 'Parking: <b>' + esc(t.parking.name || 'Pinned') + '</b>' : 'No parking spot yet.'}</p>
      <div class="row"><button class="pri" data-trip="route">Make walking routes</button><button data-trip="fail">If this route fails</button></div>
      ${routes.length ? '<ul class="sm">' + routes.map((r, i) => `<li><b style="color:${COLORS[r.label]}">${esc(r.label)}</b> · ${fmtM(r.meters)} · ${r.source === 'osrm' ? 'walking route' : 'straight-line fallback'}${t.active === i ? ' · using now' : ''}</li>`).join('') + '</ul>' : ''}
      <h3>Points</h3>
      <div class="row"><button data-trip="tap" data-which="rally">Drop rally point</button><button data-trip="tap" data-which="strong">Drop strong point</button><button data-trip="tap" data-which="choke">Drop chokepoint</button></div>
      <div class="row"><button data-trip="strong">Find strong points nearby</button><button data-trip="around">What's around me</button></div>
      ${(t.points || []).map(p => `<div class="sm"><b>${esc(p.name)}</b> · ${esc(p.kind)}${p.auto ? ' · suggested' : ''}</div>`).join('') || '<p class="sm dim">Rally points are suggested at the middle of each route after routes are made.</p>'}
      <div id="trip-around">${TRIP.around.map(p => `<div class="sm">${esc(kindLabel(p.kind))}: ${esc(p.name)} · ${fmtM(K.havM(here(), p))}</div>`).join('')}</div>
      <h3>Live share</h3>
      <label class="sub">Trip ends<input id="trip-end" type="datetime-local" value="${new Date(t.end - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}" style="width:100%"></label>
      <div class="row"><button class="pri" data-trip="share">Share this trip</button><button data-trip="stop">Stop sharing</button><button data-trip="livescreen">Live share screen</button></div>
      <p class="xs dim">Share only with people you choose, and only for this trip. The key is in the invite link after #. A web page cannot use Bluetooth mesh chat.</p>
      <div id="trip-live">${liveHtml()}</div>
    `});
  };

  function liveHtml() {
    const t = current();
    if (!TRIP.share) return '<p class="sm dim">Sharing is off.</p>';
    const me = here();
    const rows = Object.values(TRIP.peers).map(p => {
      const d = K.havM(me, p), b = Math.round(K.bearing(me, p));
      return `<div class="sm"><b>${esc(p.name || 'Person')}</b> · ${fmtM(d)} · ${b}°</div>`;
    }).join('');
    return `<p class="sm">Sharing until ${esc(new Date(t && t.end || Date.now()).toLocaleString())}. People on this trip: ${Object.keys(TRIP.peers).length + 1}.</p>${rows || '<p class="sm dim">Waiting for the other phones.</p>'}`;
  }

  TRIP.draw = function (ctx) {
    const t = current();
    if (!t) return;
    (t.routes || []).forEach((r, i) => {
      if (!r.line || r.line.length < 2) return;
      ctx.beginPath();
      r.line.forEach((p, n) => { const [x, y] = toS(p.lat, p.lon); n ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.strokeStyle = COLORS[r.label] || '#fff';
      ctx.lineWidth = t.active === i ? 5 : 3;
      ctx.globalAlpha = t.active == null || t.active === i ? 0.95 : 0.55;
      ctx.stroke();
      ctx.globalAlpha = 1;
      const mid = K.pointAlong(r.line, 0.55);
      if (mid) { const [x, y] = toS(mid.lat, mid.lon); ctx.fillStyle = COLORS[r.label]; ctx.font = 'bold 12px sans-serif'; ctx.fillText(r.label, x + 4, y - 4); }
    });
    const mark = (p, color, label) => {
      if (!p) return;
      const [x, y] = toS(p.lat, p.lon);
      ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fillStyle = color; ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '11px sans-serif'; ctx.fillText(label, x + 9, y + 3);
    };
    mark(t.parking, '#ffffff', 'Parking');
    mark(t.target, '#ff5d5d', (t.target && t.target.name) || 'Target');
    (t.points || []).forEach(p => mark(p, p.kind === 'rally' ? '#34d8ff' : p.kind === 'strong' ? '#3dff9a' : '#ffb000', p.name));
    Object.values(TRIP.peers).forEach(p => mark(p, '#d46bff', p.name || 'Person'));
    (TRIP.around || []).slice(0, 12).forEach(p => mark(p, '#9ad', kindLabel(p.kind)));
  };

  TRIP.onTap = function (lat, lon) {
    if (!TRIP.pick) return false;
    const which = TRIP.pick; TRIP.pick = null;
    const t = current() || blank();
    const name = prompt(which === 'target' ? 'Name this target' : which === 'parking' ? 'Name this parking spot' : 'Name this point', which === 'target' ? 'Target' : which === 'parking' ? 'Parking' : which === 'rally' ? 'Rally' : which === 'strong' ? 'Strong point' : 'Chokepoint') || which;
    if (which === 'target') t.target = { lat, lon, name };
    else if (which === 'parking') t.parking = { lat, lon, name };
    else { t.points = t.points || []; t.points.push({ id: uid(), kind: which, name, lat, lon }); }
    put(t);
    Map_.forceOv = true;
    toast('Saved on this phone');
    TRIP.sheet();
    return true;
  };

  /* ---------- encrypted live share ---------- */
  function topicOf(id) { return 'lc-trip-' + id.replace(/[^a-z0-9]/gi, '').slice(0, 24); }

  function mqttLen(n) { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; o.push(d); } while (n); return o; }
  function mqttStr(s) { const b = new TextEncoder().encode(s); return [b.length >> 8, b.length & 255, ...b]; }
  function mqttConnectPacket(id) {
    const vh = [...mqttStr('MQTT'), 4, 2, 0, 30];
    const pl = mqttStr(id);
    const body = [...vh, ...pl];
    return new Uint8Array([0x10, ...mqttLen(body.length), ...body]);
  }
  function mqttSubPacket(topic) {
    const body = [0, 1, ...mqttStr(topic), 0];
    return new Uint8Array([0x82, ...mqttLen(body.length), ...body]);
  }
  function mqttPubPacket(topic, payload) {
    const body = [...mqttStr(topic), ...new TextEncoder().encode(payload)];
    return new Uint8Array([0x30, ...mqttLen(body.length), ...body]);
  }
  function mqttReadPub(buf) {
    const u = new Uint8Array(buf);
    if ((u[0] >> 4) !== 3) return null;
    let i = 1, mul = 1, len = 0;
    do { len += (u[i] & 127) * mul; mul *= 128; } while (u[i++] & 128);
    const tlen = (u[i] << 8) | u[i + 1];
    const payload = u.subarray(i + 2 + tlen, i + len);
    return new TextDecoder().decode(payload);
  }
  function openMqtt(topic, onText) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket('wss://broker.emqx.io:8084/mqtt', 'mqtt');
      ws.binaryType = 'arraybuffer';
      const t = setTimeout(() => { try { ws.close(); } catch (e) {} reject(new Error('Relay timed out')); }, 8000);
      ws.onopen = () => ws.send(mqttConnectPacket('lc' + Math.random().toString(16).slice(2, 12)));
      ws.onerror = () => { clearTimeout(t); reject(new Error('Relay unavailable')); };
      ws.onmessage = ev => {
        const u = new Uint8Array(ev.data);
        if ((u[0] >> 4) === 2) { clearTimeout(t); ws.send(mqttSubPacket(topic)); resolve(ws); }
        else { const text = mqttReadPub(ev.data); if (text) onText(text); }
      };
    });
  }
  async function onShareText(text) {
    if (!TRIP.share) return;
    try {
      const msg = await K.openShare(TRIP.share.key, text);
      if (!msg || msg.trip !== TRIP.share.trip) return;
      if (msg.exp && Date.now() > msg.exp) return;
      if (msg.kind === 'pos' && msg.from && msg.from !== TRIP.share.me) TRIP.peers[msg.from] = msg;
      if (msg.kind === 'plan' && msg.plan) applyPlan(msg.plan);
      const box = document.getElementById('trip-live');
      if (box) box.innerHTML = liveHtml();
      Map_.forceOv = true;
    } catch (e) {}
  }
  async function publish(obj) {
    if (!TRIP.share || !TRIP.share.ws || TRIP.share.ws.readyState !== 1) return;
    const packed = await K.sealShare(TRIP.share.key, obj);
    TRIP.share.ws.send(mqttPubPacket(TRIP.share.topic, packed));
  }

  function applyPlan(plan) {
    const t = current() || blank();
    if (plan.target) t.target = plan.target;
    if (plan.parking) t.parking = plan.parking;
    if (plan.routes) t.routes = plan.routes;
    if (plan.points) t.points = plan.points;
    if (plan.end) t.end = plan.end;
    if (plan.plan) t.plan = plan.plan;
    put(t);
    if (plan.plan && window.TRIPPLAN) {
      const list = TRIPPLAN.plans().filter(p => p.id !== plan.plan.id);
      list.unshift(plan.plan);
      A.st.set('tripplans', list.slice(0, 20));
      A.st.set('tripplancur', plan.plan.id);
    }
  }

  function planPayload(t) {
    return { target: t.target, parking: t.parking, routes: (t.routes || []).map(r => ({ label: r.label, meters: r.meters, source: r.source, line: (r.line || []).filter((_, i, a) => i % Math.ceil(a.length / 40) === 0 || i === a.length - 1) })), points: t.points, end: t.end, plan: t.plan ? { id: t.plan.id, name: t.plan.name, stops: t.plan.stops, legs: (t.plan.legs || []).map(leg => ({ mode: leg.mode, active: leg.active, points: leg.points, routes: (leg.routes || []).map(r => ({ label: r.label, meters: r.meters, seconds: r.seconds, line: (r.line || []).filter((_, i, a) => i % Math.ceil(Math.max(1, a.length) / 40) === 0 || i === a.length - 1) })) })) } : null };
  }

  TRIP.startShare = async function () {
    const t = current();
    if (!t || !t.target) { toast('Set a target first'); return; }
    const endEl = document.getElementById('trip-end');
    if (endEl && endEl.value) t.end = new Date(endEl.value).getTime();
    if (!t.end || t.end < Date.now()) t.end = Date.now() + 12 * 3600e3;
    const key = K.newShareKey();
    const me = (CH.d && CH.d.name) || 'Me';
    TRIP.share = { key, topic: topicOf(t.id + Math.random().toString(36).slice(2, 8)), trip: t.id, me, end: t.end };
    t.share = { topic: TRIP.share.topic, end: t.end };
    put(t);
    const link = location.origin + location.pathname + '#tripshare=' + encodeURIComponent(TRIP.share.topic) + '&k=' + K.b64(key) + '&trip=' + encodeURIComponent(t.id) + '&end=' + t.end;
    TRIP.share.link = link;
    TRIP.share.ws = await openMqtt(TRIP.share.topic, onShareText);
    await publish({ v: 1, kind: 'plan', trip: t.id, exp: t.end, plan: planPayload(t) });
    TRIP.timer = setInterval(() => TRIP.tick(), 10000);
    TRIP.tick();
    TRIP.liveScreen();
  };

  TRIP.tick = function () {
    if (!TRIP.share) return;
    if (Date.now() > TRIP.share.end) { TRIP.stopShare(); toast('Trip share ended'); return; }
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(pos => {
      publish({ v: 1, kind: 'pos', trip: TRIP.share.trip, from: TRIP.share.me, name: TRIP.share.me, lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy, t: Date.now(), exp: TRIP.share.end }).catch(() => {});
    }, () => {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 });
  };

  TRIP.stopShare = function () {
    clearInterval(TRIP.timer); clearInterval(TRIP.poll);
    TRIP.timer = TRIP.poll = 0;
    try { if (TRIP.share && TRIP.share.ws) TRIP.share.ws.close(); } catch (e) {}
    if (TRIP.share && TRIP.share.key) TRIP.share.key.fill(0);
    TRIP.share = null;
    TRIP.peers = {};
    const t = current();
    if (t) { t.share = null; put(t); }
    Map_.forceOv = true;
  };

  TRIP.joinFromHash = function () {
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    const topic = h.get('tripshare'), k = h.get('k'), trip = h.get('trip'), end = +h.get('end');
    if (!topic || !k || !trip) return;
    if (end && Date.now() > end) { toast('That trip share has ended'); return; }
    TRIP.share = { key: K.unb64(k), topic, trip, me: (CH.d && CH.d.name) || 'Me', end: end || Date.now() + 12 * 3600e3 };
    const t = current() || blank();
    t.id = trip; t.end = TRIP.share.end; put(t);
    openMqtt(topic, onShareText).then(ws => { if (TRIP.share) TRIP.share.ws = ws; TRIP.tick(); }).catch(() => toast('Could not reach the trip relay'));
    TRIP.timer = setInterval(() => TRIP.tick(), 10000);
    toast('Joined the trip share');
  };

  TRIP.liveScreen = function () {
    const link = TRIP.share && TRIP.share.link;
    let qr = '';
    try { if (link && typeof QR !== 'undefined') qr = QR.svg(link); } catch (e) {}
    UI.open({ id: 'triplive', title: 'Live trip share', full: true, html: `
      <p class="sm">Only people with this invite can read positions. The secret is after #, so the website host does not receive it. Messages are encrypted on the phone. The relay only sees scrambled text and does not get the key.</p>
      ${link ? `<div class="qr" style="text-align:center">${qr}</div><p class="xs" style="word-break:break-all">${esc(link)}</p><div class="row"><button class="pri" data-trip="copylink">Copy invite</button></div>` : '<p class="sm">Sharing is off. Start a share from Target.</p>'}
      <div id="trip-live">${liveHtml()}</div>
      <div class="row"><button data-trip="stop">Stop sharing</button></div>
      <p class="xs dim">Bluetooth mesh chat cannot run inside this web app. This share uses an encrypted internet relay instead.</p>
    `});
  };

  TRIP.failRoute = function () {
    const t = current();
    if (!t || !t.routes || !t.routes.length) { toast('Make routes first'); return; }
    const pos = here();
    const near = K.nearestOnRoutes(t.routes.filter((_, i) => i !== (t.active || 0)), pos) || K.nearestOnRoutes(t.routes, pos);
    if (!near) return;
    const idx = t.routes.findIndex(r => r.label === near.label);
    t.active = idx < 0 ? 0 : idx;
    put(t);
    const rally = K.nearestPoint((t.points || []).filter(p => p.kind === 'rally'), pos);
    Map_.forceOv = true;
    toast('Switched to ' + t.routes[t.active].label + (rally ? '. Nearest rally: ' + rally.point.name + ' (' + fmtM(rally.meters) + ')' : ''), 5000);
    TRIP.sheet();
  };

  document.addEventListener('click', async e => {
    const b = e.target.closest && e.target.closest('[data-trip]');
    if (!b) return;
    const a = b.dataset.trip;
    try {
      if (a === 'open') TRIP.sheet();
      else if (a === 'pick') await CON.pick(b.dataset.fill || 'book');
      else if (a === 'vcf') { CON._fill = b.dataset.fill || 'book'; const inp = document.getElementById('trip-vcf') || Object.assign(document.body.appendChild(document.createElement('input')), { type: 'file', id: 'trip-vcf', accept: '.vcf,text/vcard', hidden: true }); inp.click(); }
      else if (a === 'cam') await PERM.askCam();
      else if (a === 'loc') PERM.askLoc();
      else if (a === 'perms') PERM.sheet();
      else if (a === 'search') {
        const which = b.dataset.which;
        const q = (document.getElementById(which === 'target' ? 'trip-tq' : 'trip-pq') || {}).value;
        if (!q) { toast('Type an address'); return; }
        const hit = await geocode(q);
        const t = current() || blank();
        t[which] = { lat: hit.lat, lon: hit.lon, name: hit.name.split(',')[0] };
        put(t); setView(hit.lat, hit.lon, 15); TRIP.sheet();
      } else if (a === 'tap') {
        TRIP.pick = b.dataset.which;
        for (const id of [...UI.ovs.keys()]) UI._rm(id);
        showTab('map');
        toast('Tap the map', 3000);
      } else if (a === 'route') {
        const t = current();
        const nm = document.getElementById('trip-name');
        if (t && nm) t.name = nm.value.slice(0, 40) || t.name;
        if (!t || !t.target || !t.parking) { toast('Set parking and target first'); return; }
        b.disabled = true; await routeTrip(t); b.disabled = false; TRIP.sheet();
        showTab('map');
      } else if (a === 'fail') TRIP.failRoute();
      else if (a === 'strong') {
        const pos = (current() && current().target) || here();
        TRIP.strong = await overpass(pos.lat, pos.lon, 700);
        const t = current() || blank();
        t.points = (t.points || []).filter(p => p.kind !== 'strong' || !p.auto);
        TRIP.strong.filter(p => /police|hospital|fire_station|cafe|restaurant|library|townhall/.test(p.kind)).slice(0, 8).forEach(p => t.points.push({ id: uid(), kind: 'strong', name: p.name, lat: p.lat, lon: p.lon, auto: 1 }));
        put(t); TRIP.sheet();
      } else if (a === 'around') {
        const pos = here();
        TRIP.around = await overpass(pos.lat, pos.lon, 500);
        Map_.forceOv = true; TRIP.sheet();
      } else if (a === 'share') await TRIP.startShare();
      else if (a === 'stop') { TRIP.stopShare(); toast('Sharing stopped and the trip key was wiped'); }
      else if (a === 'livescreen') TRIP.liveScreen();
      else if (a === 'copylink' && TRIP.share) copyText(TRIP.share.link);
    } catch (err) { b.disabled = false; toast(err.message || 'Could not finish that', 3500); }
  });
  document.addEventListener('change', e => {
    if (e.target && e.target.id === 'trip-vcf' && e.target.files && e.target.files[0]) {
      CON.readFile(e.target.files[0], CON._fill || 'book');
      e.target.value = '';
    }
  });

  const prevTap = onMapTap;
  onMapTap = function (x, y) {
    if (TRIP.pick) { const [lat, lon] = fromS(x, y); TRIP.onTap(lat, lon); return; }
    return prevTap(x, y);
  };
  const prevDraw = drawOverlay;
  drawOverlay = function () { prevDraw(); try { TRIP.draw(Map_.oc.getContext('2d')); } catch (e) {} };
  const prevTb = toolbarRender;
  toolbarRender = function () {
    prevTb();
    const t = document.getElementById('maptools');
    if (t) t.querySelectorAll('[data-trip="open"]').forEach(n => n.remove());
  };

  const prevHouse = PL.screens.household;
  PL.screens.household = function () {
    const view = prevHouse.call(this);
    const P = PL.d.people || [];
    view.html = CON.buttons('household') + view.html;
    P.forEach((p, i) => {
      const needle = `<label class="sub">Medical needs (leave empty if none)<input data-plf="people.${i}.med"`;
      const extra = `<label class="sub">Phone<input data-plf="people.${i}.ph" value="${esc(p.ph || '')}" maxlength="40" style="width:100%"></label><label class="sub">Email<input data-plf="people.${i}.em" value="${esc(p.em || '')}" maxlength="80" style="width:100%"></label>`;
      view.html = view.html.replace(needle, extra + needle);
    });
    return view;
  };

  if (typeof FOPS !== 'undefined' && FOPS.ed) {
    const prevEd = FOPS.ed;
    FOPS.ed = function (p) {
      prevEd.call(this, p);
      const box = document.getElementById('fo-team');
      if (box && !document.getElementById('trip-team-import')) box.insertAdjacentHTML('beforebegin', '<div id="trip-team-import">' + CON.buttons('team') + '</div>');
    };
  }

  const prevFF = FF.render;
  FF.render = function () {
    prevFF.call(this);
    try {
      const el = document.querySelector('#t-ff .in');
      if (el && !document.getElementById('trip-contacts')) el.insertAdjacentHTML('beforeend', CON.card());
    } catch (e) {}
  };

  const prevDisplay = renderDisplay;
  renderDisplay = function (el) {
    prevDisplay(el);
    PERM.refresh().then(() => { if (el && !el.querySelector('#perm-card')) el.insertAdjacentHTML('beforeend', PERM.html()); });
  };

  const prevStart = startApp;
  startApp = async function (res) {
    await prevStart(res);
    try { toolbarRender(); } catch (e) {}
    try { TRIP.joinFromHash(); } catch (e) {}
    setTimeout(() => { PERM.maybeOnboard().catch(() => {}); }, 900);
  };

  window.TRIP = TRIP;
  window.TRIPCON = CON;
})();
