/* Family central place + climate helpers.
   Pure functions: rounding, geographic center, shared-location filter, climate summary.
   Coordinates sent to any outside weather service must go through roundCoord / archiveUrl. */
(function (root) {
  'use strict';

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const ARCHIVE_HOST = 'https://archive-api.open-meteo.com/v1/archive';

  function finite(n) {
    const x = Number(n);
    return Number.isFinite(x) ? x : null;
  }

  /* About 1 decimal place ≈ 11 km, city / area level. */
  function round1(n) {
    const x = finite(n);
    if (x == null) return null;
    return Number(x.toFixed(1));
  }

  function roundCoord(lat, lon) {
    const la = round1(lat), lo = round1(lon);
    if (la == null || lo == null) return null;
    if (Math.abs(la) > 90 || Math.abs(lo) > 180) return null;
    return { lat: la, lon: lo };
  }

  function normLon(lon) {
    let x = lon;
    while (x > 180) x -= 360;
    while (x < -180) x += 360;
    return x;
  }

  /* Spherical geographic center. Handles the date line; falls back to a
     simple average only when every point is missing. */
  function centroid(points) {
    const pts = [];
    for (const p of points || []) {
      if (!p) continue;
      const lat = finite(p.lat != null ? p.lat : p[0]);
      const lon = finite(p.lon != null ? p.lon : p[1]);
      if (lat == null || lon == null) continue;
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      pts.push({ lat, lon });
    }
    if (!pts.length) return null;
    if (pts.length === 1) return { lat: pts[0].lat, lon: pts[0].lon };
    let x = 0, y = 0, z = 0;
    for (const p of pts) {
      const la = p.lat * Math.PI / 180, lo = p.lon * Math.PI / 180;
      const cl = Math.cos(la);
      x += cl * Math.cos(lo);
      y += cl * Math.sin(lo);
      z += Math.sin(la);
    }
    x /= pts.length; y /= pts.length; z /= pts.length;
    const hyp = Math.sqrt(x * x + y * y);
    if (hyp < 1e-12 && Math.abs(z) < 1e-12) return null;
    return {
      lat: Math.atan2(z, hyp) * 180 / Math.PI,
      lon: normLon(Math.atan2(y, x) * 180 / Math.PI)
    };
  }

  function archiveUrl(lat, lon, startDate, endDate) {
    const c = roundCoord(lat, lon);
    if (!c) throw new Error('Coordinates are not valid');
    const start = String(startDate || '');
    const end = String(endDate || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
      throw new Error('Climate dates must be YYYY-MM-DD');
    }
    const q = new URLSearchParams({
      latitude: c.lat.toFixed(1),
      longitude: c.lon.toFixed(1),
      start_date: start,
      end_date: end,
      daily: 'temperature_2m_max,temperature_2m_min',
      temperature_unit: 'fahrenheit',
      timezone: 'auto'
    });
    return ARCHIVE_HOST + '?' + q.toString();
  }

  function climateYears(now) {
    const y = (now instanceof Date ? now : new Date(now || Date.now())).getUTCFullYear();
    const endYear = y - 1;
    const startYear = endYear - 9;
    return {
      startYear,
      endYear,
      start: startYear + '-01-01',
      end: endYear + '-12-31',
      label: startYear + '–' + endYear
    };
  }

  function mean(arr) {
    if (!arr.length) return null;
    let s = 0;
    for (const v of arr) s += v;
    return s / arr.length;
  }

  function climateFromDaily(daily) {
    const time = (daily && daily.time) || [];
    const hi = (daily && daily.temperature_2m_max) || [];
    const lo = (daily && daily.temperature_2m_min) || [];
    const buckets = Array.from({ length: 12 }, () => ({ hi: [], lo: [], mid: [] }));
    let recHi = null, recLo = null, recHiDay = '', recLoDay = '';
    const allHi = [], allLo = [], allMid = [];
    const n = Math.min(time.length, hi.length, lo.length);
    for (let i = 0; i < n; i++) {
      const day = String(time[i] || '');
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
      if (!m) continue;
      const month = Number(m[2]) - 1;
      if (month < 0 || month > 11) continue;
      const h = finite(hi[i]), l = finite(lo[i]);
      if (h == null || l == null) continue;
      buckets[month].hi.push(h);
      buckets[month].lo.push(l);
      buckets[month].mid.push((h + l) / 2);
      allHi.push(h); allLo.push(l); allMid.push((h + l) / 2);
      if (recHi == null || h > recHi) { recHi = h; recHiDay = day; }
      if (recLo == null || l < recLo) { recLo = l; recLoDay = day; }
    }
    if (!allHi.length) return null;
    const months = buckets.map((b, i) => ({
      i,
      name: MONTHS[i],
      high: mean(b.hi),
      low: mean(b.lo),
      avg: mean(b.mid),
      n: b.hi.length
    }));
    let hottest = months[0], coldest = months[0];
    for (const m of months) {
      if (m.high != null && (hottest.high == null || m.high > hottest.high)) hottest = m;
      if (m.low != null && (coldest.low == null || m.low < coldest.low)) coldest = m;
    }
    return {
      months,
      yearHigh: mean(allHi),
      yearLow: mean(allLo),
      yearAvg: mean(allMid),
      hottest: hottest && hottest.name,
      coldest: coldest && coldest.name,
      recordHigh: recHi,
      recordLow: recLo,
      recordHighDay: recHiDay,
      recordLowDay: recLoDay,
      days: allHi.length
    };
  }

  /* Keep only people who shared a location with family.
     live: [{pk, name, lat, lon, conv}]
     addresses: [{from, who, lat, lon, vis, own, label}]
     myPk, myShare: whether I am currently sharing with family
     myFix: {lat, lon} used only when myShare is true */
  function sharedFamilyLocations(opts) {
    const o = opts || {};
    const myPk = o.myPk || '';
    const familyConvs = new Set(o.familyConvs || []);
    const out = [];
    const seen = new Set();

    const peopleWithAddress = new Set();

    function add(row) {
      if (!row || !row.pk) return;
      const c = roundCoord(row.lat, row.lon);
      if (!c) return;
      const key = row.key || (row.pk + ':' + (row.label || row.src || ''));
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        pk: row.pk,
        name: String(row.name || 'Member').slice(0, 40),
        lat: Number(row.lat),
        lon: Number(row.lon),
        qlat: c.lat,
        qlon: c.lon,
        src: row.src,
        label: String(row.label || row.name || 'Shared location').slice(0, 60)
      });
    }

    for (const a of o.addresses || []) {
      if (!a || a.del) continue;
      if (a.own) {
        if (a.vis === 'me' || !a.vis) continue;
      }
      const pk = a.own ? myPk || 'me' : (a.from || a.pk);
      peopleWithAddress.add(pk);
      add({
        pk,
        key: 'addr:' + pk + ':' + (a.id || a.label || '') + ':' + a.lat + ':' + a.lon,
        name: a.own ? (o.myName || 'You') : (a.who || a.by || 'Member'),
        lat: a.lat, lon: a.lon,
        src: 'address',
        label: a.label || a.addr || 'Shared address'
      });
    }

    for (const v of o.live || []) {
      if (!v || !v.pk) continue;
      if (familyConvs.size && v.conv && !familyConvs.has(v.conv)) continue;
      if (peopleWithAddress.has(v.pk)) continue;
      add({
        pk: v.pk,
        key: 'live:' + v.pk,
        name: v.name || 'Member',
        lat: v.lat, lon: v.lon,
        src: 'live',
        label: (v.name || 'Member') + ' (live)'
      });
    }

    if (o.myShare && o.myFix && myPk && !peopleWithAddress.has(myPk)) {
      add({
        pk: myPk,
        key: 'live:' + myPk,
        name: o.myName || 'You',
        lat: o.myFix.lat, lon: o.myFix.lon,
        src: 'live',
        label: (o.myName || 'You') + ' (sharing)'
      });
    }

    return out;
  }

  function cacheKey(lat, lon, years) {
    const c = roundCoord(lat, lon);
    if (!c) return '';
    const y = years || climateYears();
    return 'clim1:' + c.lat.toFixed(1) + ':' + c.lon.toFixed(1) + ':' + y.startYear + '-' + y.endYear;
  }

  const api = {
    MONTHS,
    round1,
    roundCoord,
    centroid,
    archiveUrl,
    climateYears,
    climateFromDaily,
    sharedFamilyLocations,
    cacheKey
  };

  root.FamilyPlace = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
