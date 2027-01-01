/* Named multi-leg trip plans: stops, chosen routes, ETA, radar math, and arrival history. */
(function (root) {
  'use strict';

  const WALK_MPS = 1.4;
  const LEG_COLORS = ['#3dff9a', '#34d8ff', '#ffb000', '#ff7ad9', '#c9a0ff', '#ffffff'];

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
    for (let i = 1; i < (line || []).length; i++) n += havM(line[i - 1], line[i]);
    return n;
  }

  function blankPlan(name) {
    return {
      id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: String(name || 'Trip plan').slice(0, 40),
      stops: [],
      legs: [],
      history: [],
      run: null,
      t: Date.now()
    };
  }

  function duplicatePlan(plan) {
    const copy = JSON.parse(JSON.stringify(plan));
    copy.id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    copy.name = String(plan.name || 'Trip plan').slice(0, 34) + ' copy';
    copy.run = null;
    copy.t = Date.now();
    return copy;
  }

  function defaultMode(index, stopCount) {
    return index === stopCount - 2 ? 'walk' : 'drive';
  }

  function syncLegs(plan) {
    const stops = plan.stops || [];
    const prev = plan.legs || [];
    const legs = [];
    for (let i = 0; i < stops.length - 1; i++) {
      const old = prev[i];
      const same = old && old.fromId === stops[i].id && old.toId === stops[i + 1].id;
      legs.push(same ? old : {
        id: 'l' + i + '-' + stops[i].id,
        fromId: stops[i].id,
        toId: stops[i + 1].id,
        mode: defaultMode(i, stops.length),
        routes: [],
        active: 0,
        points: []
      });
    }
    plan.legs = legs;
    return plan;
  }

  function chosen(leg) {
    if (!leg || !leg.routes || !leg.routes.length) return null;
    const i = Math.max(0, Math.min(leg.routes.length - 1, leg.active || 0));
    return leg.routes[i];
  }

  function routeSeconds(route, mode) {
    if (!route) return 0;
    if (route.seconds > 0) return route.seconds;
    if (route.min > 0) return route.min * 60;
    const meters = route.meters || lineMeters(route.line);
    const speed = mode === 'walk' ? WALK_MPS : 13.4;
    return meters / speed;
  }

  function planEta(plan) {
    const legs = (plan.legs || []).map((leg, i) => {
      const route = chosen(leg);
      const seconds = routeSeconds(route, leg.mode);
      return { i, mode: leg.mode, label: route ? route.label : '', seconds, meters: route ? (route.meters || lineMeters(route.line)) : 0 };
    });
    return { legs, totalSec: legs.reduce((n, l) => n + l.seconds, 0), totalM: legs.reduce((n, l) => n + l.meters, 0) };
  }

  function nearestIndex(line, here) {
    let best = 0, bd = Infinity;
    (line || []).forEach((p, i) => {
      const d = havM(here, p);
      if (d < bd) { bd = d; best = i; }
    });
    return { index: best, meters: bd };
  }

  function remainingOn(route, here, mode) {
    if (!route || !route.line || route.line.length < 2) return { meters: 0, seconds: 0 };
    const near = nearestIndex(route.line, here);
    const rest = route.line.slice(near.index);
    const meters = lineMeters(rest) + near.meters;
    const fullM = route.meters || lineMeters(route.line) || 1;
    const fullS = routeSeconds(route, mode);
    return { meters, seconds: fullS * Math.min(1, meters / fullM) };
  }

  function liveRemain(plan, here, legIndex) {
    const legs = plan.legs || [];
    let meters = 0, seconds = 0;
    for (let i = legIndex; i < legs.length; i++) {
      const route = chosen(legs[i]);
      if (i === legIndex && here && route) {
        const left = remainingOn(route, here, legs[i].mode);
        meters += left.meters;
        seconds += left.seconds;
      } else if (route) {
        meters += route.meters || lineMeters(route.line);
        seconds += routeSeconds(route, legs[i].mode);
      }
    }
    return { meters, seconds };
  }

  function failRoute(leg) {
    if (!leg || !leg.routes || leg.routes.length < 2) return leg;
    leg.active = ((leg.active || 0) + 1) % leg.routes.length;
    return leg;
  }

  function arrivalSummary(plan, actualByLeg) {
    const eta = planEta(plan);
    return eta.legs.map((leg, i) => ({
      leg: i + 1,
      label: leg.label,
      mode: leg.mode,
      plannedSec: Math.round(leg.seconds),
      actualSec: Math.round((actualByLeg && actualByLeg[i]) || 0)
    }));
  }

  function radarXY(me, point, rangeM, size) {
    const dist = havM(me, point);
    const br = bearing(me, point) * Math.PI / 180;
    const r = Math.min(1, dist / (rangeM || 1)) * (size / 2 - 8);
    return { x: size / 2 + Math.sin(br) * r, y: size / 2 - Math.cos(br) * r, dist, bearing: bearing(me, point) };
  }

  function radarLocal(me, point, rangeM, size) {
    const north = (point.lat - me.lat) * 111320;
    const east = (point.lon - me.lon) * 111320 * Math.cos(me.lat * Math.PI / 180);
    const dist = Math.hypot(north, east);
    const scale = (size / 2 - 8) / (rangeM || 1);
    const clamp = dist > rangeM ? rangeM / dist : 1;
    return {
      x: size / 2 + east * scale * clamp,
      y: size / 2 - north * scale * clamp,
      dist: havM(me, point),
      bearing: bearing(me, point)
    };
  }

  function buildingQuery(lat, lon, radius) {
    const r = Math.max(120, Math.round(radius || 400));
    return '[out:json][timeout:20];way["building"](around:' + r + ',' + lat + ',' + lon + ');out geom;';
  }

  function parseBuildings(json) {
    return ((json && json.elements) || []).map(el => (el.geometry || []).map(p => ({ lat: p.lat, lon: p.lon })).filter(p => isFinite(p.lat) && isFinite(p.lon))).filter(ring => ring.length >= 3);
  }

  function parseParking(json) {
    return ((json && json.elements) || []).map(el => {
      const tags = el.tags || {};
      const lat = el.lat != null ? el.lat : el.center && el.center.lat;
      const lon = el.lon != null ? el.lon : el.center && el.center.lon;
      return {
        name: tags.name || (tags.parking === 'underground' ? 'Underground parking' : tags.parking === 'multi-storey' || tags.parking === 'multi_storey' ? 'Parking garage' : 'Parking'),
        parking: tags.parking || '',
        lat, lon
      };
    }).filter(p => isFinite(p.lat) && isFinite(p.lon));
  }

  function parkingQuery(lat, lon, radius) {
    const r = radius || 800;
    return '[out:json][timeout:25];(' +
      'node["amenity"="parking"]["parking"~"multi-storey|underground|multi_storey"](around:' + r + ',' + lat + ',' + lon + ');' +
      'way["amenity"="parking"]["parking"~"multi-storey|underground|multi_storey"](around:' + r + ',' + lat + ',' + lon + ');' +
      ');out center 16;';
  }

  function fmtDur(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h) return h + ' h ' + m + ' min';
    if (m) return m + ' min ' + String(s).padStart(2, '0') + ' s';
    return s + ' s';
  }

  function thin(line, max) {
    line = line || [];
    if (line.length <= max) return line;
    const step = Math.ceil(line.length / max);
    const out = line.filter((_, i) => i % step === 0);
    if (out[out.length - 1] !== line[line.length - 1]) out.push(line[line.length - 1]);
    return out;
  }

  const api = {
    WALK_MPS, LEG_COLORS, havM, bearing, lineMeters, blankPlan, duplicatePlan, defaultMode, syncLegs,
    chosen, routeSeconds, planEta, remainingOn, liveRemain, failRoute, arrivalSummary, radarXY,
    parseParking, parkingQuery, fmtDur, thin, radarLocal, buildingQuery, parseBuildings
  };
  root.TripPlan = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
