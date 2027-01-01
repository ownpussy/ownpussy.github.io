/* Per-group sharing gate.
   Every personal item starts OFF. Only a toggled item may be included in a group send.
   Private 1:1 chats are never shareable and have no toggle. */
(function (root) {
  'use strict';

  const ITEMS = ['live', 'once', 'armory', 'lists', 'trips', 'place', 'addr'];
  const DURATIONS = { '1h': 3600e3, '2h': 7200e3, '8h': 28800e3, stop: 0 };

  function blank() {
    const o = { liveUntil: 0, liveDur: '1h' };
    for (const k of ITEMS) o[k] = false;
    return o;
  }

  function prefs(saved) {
    return Object.assign(blank(), saved || {});
  }

  function liveActive(p, now) {
    p = prefs(p);
    if (!p.live) return false;
    if (p.liveUntil && now >= p.liveUntil) return false;
    return true;
  }

  function countdown(p, now) {
    p = prefs(p);
    if (!p.live) return '';
    if (!p.liveUntil) return 'Sharing until you stop';
    const left = p.liveUntil - now;
    if (left <= 0) return 'Sharing ended';
    const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
    if (m >= 60) return Math.floor(m / 60) + ' h ' + (m % 60) + ' min left';
    return m + ' min ' + String(s).padStart(2, '0') + ' s left';
  }

  function kindOf(k, text) {
    if (k === 'live') return 'live';
    if (k === 'once' || k === 'loconce') return 'once';
    if (k === 'gaddr') return 'addr';
    if (k === 'gcentral') return 'place';
    if (k === 'gtrip') return 'trips';
    if (k === 'gkit' || k === 'glink') return 'lists';
    if (k === 'gfops' || k === 'gfopck') return 'trips';
    if (k === 'gbal') return 'armory';
    if (k === 'gshare') {
      let kind = '';
      try { kind = JSON.parse(text).kind || ''; } catch (e) {}
      if (kind === 'list') return 'lists';
      if (kind === 'supply') return 'armory';
      if (kind === 'plan') return 'trips';
      return 'lists';
    }
    return '';
  }

  /* Returns the text that may be sent, or null when this group send is not allowed. */
  function allowSend(saved, k, text, now) {
    now = now || Date.now();
    const p = prefs(saved);
    if (k === 'dm' || k === 'chat' || k === 'private') return null;
    const need = kindOf(k, text);
    if (!need) return text;
    if (need === 'live') return liveActive(p, now) ? text : null;
    return p[need] ? text : null;
  }

  function looksPrivate(value) {
    const s = JSON.stringify(value || {});
    return /"dm:|"privateChat"|"chats"|"convs"/.test(s);
  }

  /* Build the only personal bundle a group may receive. Untoggled fields are omitted.
     Armory stays out unless the armory toggle is on. Private chats are never copied. */
  function serialize(saved, data, now) {
    now = now || Date.now();
    const p = prefs(saved);
    const src = data || {};
    const out = {};
    if (liveActive(p, now) && src.live) out.live = src.live;
    if (p.once && src.once) out.once = src.once;
    if (p.armory && src.armory) out.armory = src.armory;
    if (p.lists && src.lists) out.lists = src.lists;
    if (p.trips && src.trips) out.trips = src.trips;
    if (p.place && src.place) out.place = src.place;
    if (p.addr && src.addr) out.addr = src.addr;
    if (looksPrivate(out)) throw new Error('private chat blocked');
    return out;
  }

  const api = { ITEMS, DURATIONS, blank, prefs, liveActive, countdown, kindOf, allowSend, serialize };
  root.ShareGate = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
