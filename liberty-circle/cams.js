/* Public traffic, city, and USGS river cameras.
   Lists load only for the map area in view, then stay in memory.
   River cameras are a separate layer. Gage readings come from the USGS instantaneous-values service. */
(function (root) {
  'use strict';

  const NIMS = 'https://api.waterdata.usgs.gov/nims/v0/cameras?returnFields=camId,camName,nwisId,lat,lng,stateAbrv,hideCam,smallDir,newestImageDT';
  const IV = 'https://waterservices.usgs.gov/nwis/iv/';
  const IL = 'https://services2.arcgis.com/aIrBD8yn1TDTEXoz/arcgis/rest/services/TrafficCamerasTM_Public/FeatureServer/0/query';
  const OH = 'https://api.ohgo.com/cameras';
  const IMG_OK = /^https:\/\/(cctv\.travelmidwest\.com|www\.lakecountypassage\.com|atmsqf\.iowadot\.gov|itscameras\.dot\.state\.oh\.us|usgs-nims-images\.s3\.amazonaws\.com)\//;

  function finite(n) { const x = Number(n); return Number.isFinite(x) ? x : null; }
  function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 120); }

  function nimsImage(cam) {
    const id = String(cam && cam.camId || '');
    const dir = String(cam && cam.smallDir || '');
    if (!/^[A-Za-z0-9_]+$/.test(id)) return '';
    if (!/^https:\/\/usgs-nims-images\.s3\.amazonaws\.com\/720\/[A-Za-z0-9_]+\/$/.test(dir)) return '';
    return dir + id + '_newest.jpg';
  }

  function parseNims(list) {
    const out = [];
    for (const cam of list || []) {
      if (!cam || cam.hideCam) continue;
      const lat = finite(cam.lat), lon = finite(cam.lng);
      const img = nimsImage(cam);
      if (lat == null || lon == null || !img) continue;
      out.push({
        id: 'usgs:' + cam.camId,
        lat, lon,
        name: clean(cam.camName || cam.camId),
        img,
        src: 'usgs',
        river: 1,
        site: String(cam.nwisId || '').replace(/[^0-9]/g, ''),
        state: clean(cam.stateAbrv || ''),
        ts: Date.parse(cam.newestImageDT || '') || 0
      });
    }
    return out;
  }

  function parseIllinois(features) {
    const out = [];
    for (const f of features || []) {
      const a = f.attributes || {};
      const lat = finite(a.y), lon = finite(a.x);
      let img = String(a.SnapShot || '');
      if (lat == null || lon == null || !IMG_OK.test(img)) continue;
      const dir = clean(a.CameraDirection || '');
      out.push({
        id: 'il:' + (a.OBJECTID || out.length) + ':' + dir,
        lat, lon,
        name: clean((a.CameraLocation || 'Camera') + (dir && dir !== 'NONE' ? ' · ' + dir : '')),
        img,
        src: 'il'
      });
    }
    return out;
  }

  function parseOhio(list) {
    const out = [];
    for (const site of list || []) {
      const lat = finite(site.Latitude), lon = finite(site.Longitude);
      if (lat == null || lon == null) continue;
      const cams = site.Cameras || [];
      cams.forEach((cam, i) => {
        let img = String(cam.LargeURL || cam.SmallURL || '').replace('https://itscameras.dot.state.oh.us:443/', 'https://itscameras.dot.state.oh.us/');
        if (!IMG_OK.test(img)) return;
        const dir = clean(cam.Direction || '');
        out.push({
          id: 'oh:' + site.Id + ':' + i,
          lat, lon,
          name: clean((site.Location || site.Description || 'Camera') + (dir ? ' · ' + dir : '')),
          img,
          src: 'oh'
        });
      });
    }
    return out;
  }

  function gageText(json) {
    const series = json && json.value && json.value.timeSeries || [];
    const bits = [];
    for (const t of series) {
      const name = String(t.variable && t.variable.variableName || '');
      const vals = t.values && t.values[0] && t.values[0].value || [];
      const last = vals.length ? vals[vals.length - 1] : null;
      if (!last || last.value == null || last.value === '') continue;
      const n = Number(last.value);
      if (!Number.isFinite(n) || n <= -999990) continue;
      if (/gage height/i.test(name)) bits.push('Gage height ' + n.toFixed(2) + ' ft');
      else if (/streamflow|discharge/i.test(name)) bits.push('Flow ' + (Math.abs(n) >= 100 ? Math.round(n) : n.toFixed(2)) + ' ft³/s');
    }
    return bits.join(' · ');
  }

  function ivUrl(site) {
    const id = String(site || '').replace(/[^0-9]/g, '');
    if (!id) return '';
    return IV + '?format=json&sites=' + id + '&parameterCd=00065,00060&siteStatus=all';
  }

  const api = { NIMS, IV, IL, OH, nimsImage, parseNims, parseIllinois, parseOhio, gageText, ivUrl };
  root.CamerasKit = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof CAMS === 'undefined' || typeof LV === 'undefined') return;

  const lists = {};
  async function listFile(name) {
    if (lists[name]) return lists[name];
    const r = await fetch('cam-lists/' + name + '.json', { credentials: 'omit', cache: 'no-cache' });
    if (!r.ok) throw new Error('camera list unavailable');
    lists[name] = await r.json();
    return lists[name];
  }

  function bundledRows(s, pack) {
    const rows = pack && pack.rows || [];
    const base = s.base || '';
    return rows.map(r => ({
      id: s.id + ':' + r[0],
      lat: +r[1], lon: +r[2],
      name: clean(r[3]),
      img: base ? base + encodeURIComponent(r[0]) + (s.id === 'al' ? '/snapshot.jpg' : '') : (r[4] ? '' : String(r[0])),
      hls: r[4] || undefined,
      src: s.id,
      list: pack.fetched || ''
    })).filter(q => isFinite(q.lat) && isFinite(q.lon));
  }

  async function loadIllinois() {
    const fields = 'OBJECTID,CameraLocation,CameraDirection,x,y,SnapShot';
    const out = [];
    for (let offset = 0; offset < 8000; offset += 1000) {
      const url = IL + '?where=1%3D1&outFields=' + fields + '&returnGeometry=false&resultRecordCount=1000&resultOffset=' + offset + '&f=json';
      const j = await LV.getJSON(url);
      const feats = j && j.features || [];
      out.push(...parseIllinois(feats));
      if (!feats.length || !j.exceededTransferLimit) break;
    }
    return out;
  }

  const prevLoad = CAMS.load.bind(CAMS);
  CAMS.load = async function (s) {
    try {
      if (s.id === 'nyc') {
        const rows = await listFile('nyc');
        this.cache.nyc = { ts: Date.now(), items: rows.map(([id, la, lo, n]) => ({ id: 'nyc:' + id, lat: la, lon: lo, name: n, img: 'https://webcams.nyctmc.org/api/cameras/' + id + '/image', src: 'nyc', nc: 1 })) };
        return;
      }
      if (s.kind === 'bundle2') {
        const pack = await listFile(s.id);
        this.cache[s.id] = { ts: Date.now(), items: bundledRows(s, pack) };
        return;
      }
      if (s.id === 'md') {
        await prevLoad(s);
        if (this.cache.md && this.cache.md.items && this.cache.md.items.length) return;
        const pack = await listFile('md');
        this.cache.md = { ts: Date.now(), items: (pack.cams || []).map(([id, la, lo, n]) => ({ id: 'md:' + id, lat: la, lon: lo, name: clean(n), img: '', vid: 'https://chart.maryland.gov/Video/GetVideo/' + id, src: 'md', nc: 1, list: pack.fetched || '' })) };
        return;
      }
      if (s.kind === 'il') {
        this.cache.il = { ts: Date.now(), items: await loadIllinois() };
        return;
      }
      if (s.kind === 'ohgo') {
        this.cache.oh = { ts: Date.now(), items: parseOhio(await LV.getJSON(OH)) };
        return;
      }
      return prevLoad(s);
    } catch (e) {
      if (s.id === 'md') {
        try {
          const pack = await listFile('md');
          this.cache.md = { ts: Date.now(), items: (pack.cams || []).map(([id, la, lo, n]) => ({ id: 'md:' + id, lat: la, lon: lo, name: clean(n), img: '', vid: 'https://chart.maryland.gov/Video/GetVideo/' + id, src: 'md', nc: 1, list: pack.fetched || '' })) };
          return;
        } catch (e2) {}
      }
      this.cache[s.id] = { ts: Date.now(), items: (this.cache[s.id] || {}).items || [], err: String(e.message || e).slice(0, 80) };
    }
  };

  /* River cameras leave the traffic layer. */
  for (let i = CAMSRC.length - 1; i >= 0; i--) if (CAMSRC[i].id === 'usgs') CAMSRC.splice(i, 1);
  CAMSRC.push(
    { id: 'il', n: 'Illinois DOT (Gateway)', bb: [36.9, -91.6, 42.6, -87.0], ttl: 30 * 60e3, kind: 'il' },
    { id: 'oh', n: 'Ohio DOT (OHGO)', bb: [38.3, -84.9, 42.0, -80.5], ttl: 10 * 60e3, kind: 'ohgo' }
  );

  const camsDef = LV.def('cams');
  if (camsDef) { camsDef[1] = 'Traffic & city cams'; camsDef[6] = 'Official public traffic and city cameras, loaded for the map area'; }
  if (!LV.def('river')) LV_DEFS.push(['river', 'River cams', '#4cc9f0', 'Traffic', 15 * 60e3, 0, 'USGS HIVIS river cameras']);

  const river = { ts: 0, items: [], err: '', loading: false };
  async function loadRiver() {
    if (river.loading) return river.items;
    if (river.items.length && Date.now() - river.ts < 15 * 60e3) return river.items;
    river.loading = true;
    try {
      river.items = parseNims(await LV.getJSON(NIMS));
      river.ts = Date.now();
      river.err = '';
    } catch (e) {
      river.err = String(e.message || e).slice(0, 80);
    }
    river.loading = false;
    return river.items;
  }

  LV.F.river = async function () {
    if (Map_.z < 3) throw new Error('zoom in to load river cameras');
    const items = await loadRiver();
    if (!items.length && river.err) throw new Error(river.err);
    return items;
  };

  const prevDue = LV.due.bind(LV);
  LV.due = function (id) {
    if (id === 'river') {
      if (!this.on.river || river.loading) return false;
      return !river.ts || Date.now() - river.ts > 15 * 60e3;
    }
    return prevDue(id);
  };

  function drawRiver(ctx, hits) {
    const L = river.items;
    if (!L.length) return;
    const cell = Map_.z >= 11 ? 0 : 48;
    const groups = new Map();
    for (const c of L) {
      const [x, y] = toS(c.lat, c.lon);
      if (x < -20 || y < -20 || x > Map_.w + 20 || y > Map_.h + 20) continue;
      if (!cell) { groups.set(c.id, { x, y, list: [c] }); continue; }
      const k = Math.floor(x / cell) + ':' + Math.floor(y / cell);
      const g = groups.get(k);
      if (g) { g.list.push(c); g.x = (g.x * (g.list.length - 1) + x) / g.list.length; g.y = (g.y * (g.list.length - 1) + y) / g.list.length; }
      else groups.set(k, { x, y, list: [c] });
    }
    for (const g of groups.values()) {
      const { x, y, list } = g;
      if (list.length > 1) {
        const r = Math.min(18, 8 + Math.log2(list.length) * 3);
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = 'rgba(76,201,240,.88)'; ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = '#04202a'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(list.length), x, y); ctx.textAlign = 'left';
        hits.push({ x, y, r: r + 6, t: 'lv', o: { k: 'clu', i: { lat: list[0].lat, lon: list[0].lon, n: list.length } } });
        continue;
      }
      const c = list[0];
      ctx.fillStyle = '#4cc9f0'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill(); ctx.stroke();
      hits.push({ x, y, r: 16, t: 'lv', o: { k: 'river', i: c } });
    }
  }

  const prevDraw = LV.draw.bind(LV);
  LV.draw = function (ctx, hits) {
    prevDraw(ctx, hits);
    if (this.on && this.on.river) drawRiver(ctx, hits);
  };

  const gageCache = {};
  async function gageFor(site) {
    if (!site) return '';
    const hit = gageCache[site];
    if (hit && Date.now() - hit.ts < 10 * 60e3) return hit.text;
    const url = ivUrl(site);
    if (!url) return '';
    try {
      const text = gageText(await LV.getJSON(url));
      gageCache[site] = { ts: Date.now(), text };
      return text;
    } catch (e) {
      return '';
    }
  }

  function riverCard(c) {
    const when = c.ts ? ' · image ' + agoS(Date.now() - c.ts) : '';
    showCard('<b>' + esc(c.name) + '</b>' + (c.state ? ' · ' + esc(c.state) : '') +
      '<br><img class="camimg" src="' + esc(c.img) + '" alt="USGS river camera image" referrerpolicy="no-referrer">' +
      '<br><span class="dim" id="river-gage">' + (c.site ? 'Loading gage reading…' : 'No paired gage for this camera.') + '</span>' +
      '<br><span class="dim">Camera image provided by USGS HIVIS' + when + '. Public domain.</span>' +
      (c.site ? '<br><a href="https://waterdata.usgs.gov/monitoring-location/' + esc(c.site) + '/" target="_blank" rel="noopener noreferrer">USGS site ' + esc(c.site) + '</a>' : ''));
    if (!c.site) return;
    gageFor(c.site).then(text => {
      const el = document.getElementById('river-gage');
      if (!el) return;
      el.textContent = text ? text + ' · USGS provisional reading' : 'No current gage reading for this site.';
    }).catch(() => {
      const el = document.getElementById('river-gage');
      if (el) el.textContent = 'Gage reading unavailable right now.';
    });
  }

  const prevCard = LV.card.bind(LV);
  LV.card = function (h) {
    if (h && h.k === 'river' && h.i) { riverCard(h.i); return; }
    return prevCard(h);
  };

  if (typeof CAMX !== 'undefined') {
    const prevBy = CAMX.byline;
    CAMX.byline = function (id) {
      if (id === 'il') return 'Gateway traffic information courtesy of the Illinois Department of Transportation';
      if (id === 'oh') return 'Camera image provided by Ohio DOT';
      if (id === 'usgs') return 'Camera image provided by USGS';
      return prevBy(id);
    };
  }
  CAMS.coverage = function () {
    return 'Traffic and city cameras load for the map area you are looking at. River cameras are a separate layer. Lists stay on this phone until the page is closed.';
  };
  CAMS.srcName = function (id) {
    if (id === 'il') return 'Illinois DOT (Gateway)';
    if (id === 'oh') return 'Ohio DOT (OHGO)';
    if (id === 'usgs') return 'USGS HIVIS';
    const s = CAMSRC.find(x => x.id === id);
    return s ? s.n : 'DOT';
  };

  root.RiverCams = river;
})(typeof globalThis !== 'undefined' ? globalThis : this);
