/* Liberty Circle trip helpers.
   Pure functions for contact cards, walking-route fallbacks, and encrypted trip-share payloads.
   Contact cards stay on the device. Share payloads are AES-GCM; the key lives only in the invite fragment. */
(function (root) {
  'use strict';

  function unfold(text) {
    return String(text || '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  }

  function decodeValue(raw) {
    return String(raw || '')
      .replace(/\\n/gi, '\n')
      .replace(/\\,/g, ',')
      .replace(/\\;/g, ';')
      .replace(/\\\\/g, '\\')
      .trim();
  }

  function propName(left) {
    const base = String(left || '').split(';')[0];
    const parts = base.split('.');
    return parts[parts.length - 1].toUpperCase();
  }

  /* Parse one or more vCards. Returns [{name, tel, email}]. Nothing is uploaded. */
  function parseVCard(text) {
    const src = unfold(text);
    const cards = [];
    const re = /BEGIN:VCARD([\s\S]*?)END:VCARD/gi;
    let m;
    while ((m = re.exec(src))) {
      const card = { name: '', tel: '', email: '' };
      let nFallback = '';
      for (const line of m[1].split('\n')) {
        const cut = line.indexOf(':');
        if (cut < 1) continue;
        const name = propName(line.slice(0, cut));
        const value = decodeValue(line.slice(cut + 1));
        if (!value) continue;
        if (name === 'FN' && !card.name) card.name = value.slice(0, 80);
        else if (name === 'N' && !nFallback) {
          const bits = value.split(';').map(s => s.trim()).filter(Boolean);
          nFallback = bits.length > 1 ? (bits[1] + ' ' + bits[0]).trim() : bits[0] || '';
        } else if (name === 'TEL' && !card.tel) card.tel = value.slice(0, 40);
        else if (name === 'EMAIL' && !card.email) card.email = value.slice(0, 80);
      }
      if (!card.name) card.name = nFallback.slice(0, 80);
      if (card.name || card.tel || card.email) cards.push(card);
    }
    return cards;
  }

  function havM(a, b) {
    const R = 6371000, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  function bearing(a, b) {
    const rad = Math.PI / 180;
    const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
    const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function lineMeters(line) {
    let n = 0;
    for (let i = 1; i < line.length; i++) n += havM(line[i - 1], line[i]);
    return n;
  }

  function pointAlong(line, frac) {
    if (!line || !line.length) return null;
    if (line.length === 1) return { lat: line[0].lat, lon: line[0].lon };
    const total = lineMeters(line) || 1;
    let want = total * Math.max(0, Math.min(1, frac)), walked = 0;
    for (let i = 1; i < line.length; i++) {
      const seg = havM(line[i - 1], line[i]);
      if (walked + seg >= want) {
        const t = seg ? (want - walked) / seg : 0;
        return { lat: line[i - 1].lat + (line[i].lat - line[i - 1].lat) * t, lon: line[i - 1].lon + (line[i].lon - line[i - 1].lon) * t };
      }
      walked += seg;
    }
    const last = line[line.length - 1];
    return { lat: last.lat, lon: last.lon };
  }

  function offsetPoint(a, b, meters, side) {
    const mid = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
    const br = (bearing(a, b) + (side < 0 ? -90 : 90)) * Math.PI / 180;
    const dLat = (meters * Math.cos(br)) / 111320;
    const dLon = (meters * Math.sin(br)) / (111320 * Math.max(0.2, Math.cos(mid.lat * Math.PI / 180)));
    return { lat: mid.lat + dLat, lon: mid.lon + dLon };
  }

  function straightLine(a, b, steps) {
    const n = Math.max(2, steps || 8);
    const line = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      line.push({ lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t });
    }
    return line;
  }

  function routeFromLine(line, label, source) {
    return { label, source: source || 'straight', line, meters: Math.round(lineMeters(line)) };
  }

  /* Build Main / Alt 1 / Alt 2. Uses supplied routed lines when present.
     If fewer than 3, adds offset paths, then straight lines. Always returns 3 routes. */
  function buildAlternates(park, target, routed) {
    const labels = ['Main', 'Alt 1', 'Alt 2'];
    const out = [];
    for (const r of routed || []) {
      if (!r || !Array.isArray(r.line) || r.line.length < 2) continue;
      if (out.some(x => sameish(x.line, r.line))) continue;
      out.push(routeFromLine(r.line, labels[out.length], r.source || 'route'));
      if (out.length === 3) break;
    }
    const span = Math.max(80, Math.min(400, havM(park, target) * 0.35));
    let side = 1;
    while (out.length < 3) {
      const via = offsetPoint(park, target, span * side, out.length % 2 ? -1 : 1);
      const line = straightLine(park, via, 6).concat(straightLine(via, target, 6).slice(1));
      out.push(routeFromLine(line, labels[out.length], out.length && (routed || []).length ? 'fallback' : 'straight'));
      side += 1;
    }
    out.forEach((r, i) => { r.label = labels[i]; });
    return out;
  }

  function sameish(a, b) {
    if (!a || !b || !a.length || !b.length) return false;
    const ma = pointAlong(a, 0.5), mb = pointAlong(b, 0.5);
    return ma && mb && havM(ma, mb) < 25 && Math.abs(lineMeters(a) - lineMeters(b)) < 40;
  }

  function rallySuggestions(routes) {
    return (routes || []).map((r, i) => {
      const p = pointAlong(r.line, 0.5) || { lat: 0, lon: 0 };
      return { kind: 'rally', name: 'Rally ' + (r.label || ('Alt ' + i)), lat: p.lat, lon: p.lon, route: r.label };
    });
  }

  /* Points where two routes come within `meters` of each other, away from the shared ends. */
  function convergePoints(routes, meters) {
    const lim = meters || 35;
    const hits = [];
    const list = routes || [];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const A = list[i].line || [], B = list[j].line || [];
        for (let s = 0.15; s <= 0.85; s += 0.1) {
          const pa = pointAlong(A, s), pb = pointAlong(B, s);
          if (!pa || !pb) continue;
          let best = null, bd = 1e9;
          for (const q of B) {
            const d = havM(pa, q);
            if (d < bd) { bd = d; best = q; }
          }
          if (best && bd <= lim) {
            const lat = (pa.lat + best.lat) / 2, lon = (pa.lon + best.lon) / 2;
            if (!hits.some(h => havM(h, { lat, lon }) < lim * 2)) {
              hits.push({ kind: 'choke', name: 'Routes meet', lat, lon, auto: 1 });
            }
          }
        }
      }
    }
    return hits.slice(0, 6);
  }

  function nearestOnRoutes(routes, here) {
    let best = null;
    (routes || []).forEach((r, idx) => {
      for (const p of r.line || []) {
        const d = havM(here, p);
        if (!best || d < best.meters) best = { idx, label: r.label, meters: d, lat: p.lat, lon: p.lon };
      }
    });
    return best;
  }

  function nearestPoint(points, here) {
    let best = null;
    for (const p of points || []) {
      if (!p || !isFinite(p.lat) || !isFinite(p.lon)) continue;
      const d = havM(here, p);
      if (!best || d < best.meters) best = { point: p, meters: d };
    }
    return best;
  }

  function b64(buf) {
    const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function unb64(s) {
    const t = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = t + '==='.slice((t.length + 3) % 4);
    const bin = atob(pad);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }

  async function importShareKey(raw) {
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }

  async function sealShare(rawKey, obj) {
    const key = await importShareKey(rawKey);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj))));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv); out.set(ct, 12);
    return b64(out);
  }

  async function openShare(rawKey, packed) {
    const key = await importShareKey(rawKey);
    const u = unb64(packed);
    if (u.length < 28) throw new Error('short');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, key, u.subarray(12));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  function newShareKey() {
    return crypto.getRandomValues(new Uint8Array(32));
  }

  function osrmUrl(park, target) {
    const a = park.lon.toFixed(5) + ',' + park.lat.toFixed(5);
    const b = target.lon.toFixed(5) + ',' + target.lat.toFixed(5);
    return 'https://router.project-osrm.org/route/v1/foot/' + a + ';' + b + '?alternatives=3&overview=full&geometries=geojson&steps=false';
  }

  function routesFromOsrm(json) {
    const routes = (json && json.routes) || [];
    return routes.map(r => ({
      source: 'osrm',
      line: ((r.geometry && r.geometry.coordinates) || []).map(c => ({ lon: c[0], lat: c[1] }))
    })).filter(r => r.line.length >= 2);
  }

  const api = {
    parseVCard, havM, bearing, lineMeters, pointAlong, straightLine, buildAlternates,
    rallySuggestions, convergePoints, nearestOnRoutes, nearestPoint,
    sealShare, openShare, newShareKey, b64, unb64, osrmUrl, routesFromOsrm
  };
  root.TripKit = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
