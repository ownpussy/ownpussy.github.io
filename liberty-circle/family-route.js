/* Family route helpers: Valhalla shapes, camera counts, and map grid refs. */
(function (root) {
  'use strict';

  function decodeShape(str, precision) {
    const factor = Math.pow(10, precision == null ? 6 : precision);
    let index = 0, lat = 0, lon = 0;
    const out = [];
    while (index < str.length) {
      let result = 0, shift = 0, b;
      do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      lat += (result & 1) ? ~(result >> 1) : (result >> 1);
      result = 0; shift = 0;
      do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      lon += (result & 1) ? ~(result >> 1) : (result >> 1);
      out.push([lat / factor, lon / factor]);
    }
    return out;
  }

  function havM(a, b) {
    const R = 6371000, toR = Math.PI / 180;
    const dLat = (b[0] - a[0]) * toR, dLon = (b[1] - a[1]) * toR;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  function distToSegmentM(p, a, b) {
    const ax = a[1], ay = a[0], bx = b[1], by = b[0], px = p[1], py = p[0];
    const dx = bx - ax, dy = by - ay;
    const len = dx * dx + dy * dy;
    let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
    t = Math.max(0, Math.min(1, t));
    return havM(p, [ay + t * dy, ax + t * dx]);
  }

  function camerasNear(line, cams, meters) {
    const hit = [];
    for (const cam of cams || []) {
      const p = [cam.lat, cam.lon];
      let best = Infinity;
      for (let i = 1; i < line.length; i++) best = Math.min(best, distToSegmentM(p, line[i - 1], line[i]));
      if (best <= meters) hit.push(cam);
    }
    return hit;
  }

  function isAlpr(tags) {
    tags = tags || {};
    const type = String(tags['surveillance:type'] || '').toUpperCase();
    const maker = String(tags.manufacturer || '').toLowerCase();
    return type === 'ALPR' || maker.indexOf('flock') >= 0;
  }

  function colLabel(n) {
    let s = '';
    n += 1;
    while (n > 0) { n -= 1; s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26); }
    return s;
  }

  function gridRef(lat, lon, origin, cellM) {
    const north = havM([origin.lat, origin.lon], [lat, origin.lon]) * (lat >= origin.lat ? 1 : -1);
    const east = havM([origin.lat, origin.lon], [origin.lat, lon]) * (lon >= origin.lon ? 1 : -1);
    const col = Math.floor(east / cellM);
    const row = Math.floor(north / cellM) + 1;
    return colLabel(col) + row;
  }

  function cellMeters(key) {
    return { '100ft': 30.48, '0.1mi': 160.934, '0.5mi': 804.672, '1mi': 1609.344 }[key] || 160.934;
  }

  const api = { decodeShape, havM, camerasNear, isAlpr, gridRef, cellMeters, colLabel };
  root.FamilyRoute = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
