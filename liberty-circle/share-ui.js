/* What I share: per-group toggles. All off until the owner turns one on. */
(function () {
  'use strict';
  if (typeof ShareGate === 'undefined') return;

  function gidOf(convKey) {
    if (convKey === 'fam') return 'fam';
    if (convKey && convKey.startsWith('grp:')) return convKey.slice(4);
    return '';
  }
  function all() { return (A.st && A.st.get('sharegate', {})) || {}; }
  function get(gid) { return ShareGate.prefs(all()[gid]); }
  function set(gid, p) { const o = all(); o[gid] = ShareGate.prefs(p); A.st.set('sharegate', o); }
  function expire(gid) {
    const p = get(gid);
    if (p.live && p.liveUntil && Date.now() >= p.liveUntil) {
      p.live = false; p.liveUntil = 0; set(gid, p);
      try { if (typeof LOC !== 'undefined') LOC.setRule(gid === 'fam' ? 'fam' : 'grp:' + gid, 'off', 0); } catch (e) {}
      return true;
    }
    return false;
  }

  window.sharePrefs = get;
  window.shareAllow = function (convKey, k, text) {
    const gid = gidOf(convKey);
    if (!gid) return text;
    expire(gid);
    return ShareGate.allowSend(get(gid), k, text, Date.now());
  };

  function panel(gid) {
    expire(gid);
    const p = get(gid);
    const row = (key, label) => `<label class="tog"><input type="checkbox" data-sg="tog" data-gid="${esc(gid)}" data-k="${key}" ${p[key] ? 'checked' : ''}> ${label}</label>`;
    return `<div class="box" id="share-gate" data-gt="all"><h3>What I share</h3>
      <p class="sm">Everything here is off until you turn it on. Only the items you turn on can be sent to this group.</p>
      ${row('live', 'Live location')}
      <div class="row" style="margin:.2rem 0 .5rem">${[['1h','1 hour'],['2h','2 hours'],['8h','8 hours'],['stop','Until I stop']].map(([k,n]) => `<button type="button" data-sg="dur" data-gid="${esc(gid)}" data-d="${k}" class="${p.liveDur === k ? 'on' : ''}">${n}</button>`).join('')}
        <button type="button" data-sg="stop" data-gid="${esc(gid)}">Stop</button></div>
      <p class="sm" id="sg-count" data-gid="${esc(gid)}">${esc(ShareGate.countdown(p, Date.now()) || 'Live location is off')}</p>
      ${row('once', 'One-time current location')}
      <div class="row"><button type="button" data-sg="once" data-gid="${esc(gid)}">Send my location once</button></div>
      ${row('armory', 'Armory and inventory')}
      ${row('lists', 'Checklists')}
      ${row('trips', 'Trips, targets and routes')}
      ${row('place', 'Family place')}
      ${row('addr', 'Addresses')}
      <p class="sm"><b>Private 1:1 chats are never shareable.</b> There is no switch for them. They stay on this phone and are not included in anything sent to the group.</p>
    </div>`;
  }

  function startLive(gid) {
    const p = get(gid);
    const ms = ShareGate.DURATIONS[p.liveDur] || 0;
    p.live = true;
    p.liveUntil = ms ? Date.now() + ms : 0;
    set(gid, p);
    const key = gid === 'fam' ? 'fam' : 'grp:' + gid;
    const mins = ms ? Math.round(ms / 60000) : 0;
    try { LOC.setRule(key, 'exact', mins); } catch (e) {}
  }
  function stopLive(gid) {
    const p = get(gid);
    p.live = false; p.liveUntil = 0; set(gid, p);
    try { LOC.setRule(gid === 'fam' ? 'fam' : 'grp:' + gid, 'off', 0); } catch (e) {}
  }

  document.addEventListener('change', e => {
    const el = e.target;
    if (!el || !el.dataset || el.dataset.sg !== 'tog') return;
    const gid = el.dataset.gid, k = el.dataset.k, p = get(gid);
    if (k === 'live') { if (el.checked) startLive(gid); else stopLive(gid); }
    else { p[k] = !!el.checked; set(gid, p); }
    if (UI.ovs.has('ffg')) FF.group(gid, true);
  });
  document.addEventListener('click', async e => {
    const b = e.target.closest && e.target.closest('[data-sg]');
    if (!b || b.dataset.sg === 'tog') return;
    const gid = b.dataset.gid;
    if (b.dataset.sg === 'dur') { const p = get(gid); p.liveDur = b.dataset.d; set(gid, p); if (p.live) startLive(gid); if (UI.ovs.has('ffg')) FF.group(gid, true); }
    else if (b.dataset.sg === 'stop') { stopLive(gid); toast('Live location stopped'); if (UI.ovs.has('ffg')) FF.group(gid, true); }
    else if (b.dataset.sg === 'once') {
      if (!get(gid).once) { toast('Turn on one-time current location first'); return; }
      if (!navigator.geolocation) { toast('Location is not available'); return; }
      navigator.geolocation.getCurrentPosition(async pos => {
        const text = JSON.stringify({ lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy, t: Date.now() });
        try { await CH.sendGroup(gid === 'fam' ? 'fam' : 'grp:' + gid, 'once', text); toast('Location sent once'); }
        catch (err) { toast(err.message || 'Not sent'); }
      }, () => toast('Location permission is needed'), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    }
  });

  setInterval(() => {
    const el = document.getElementById('sg-count');
    if (!el) return;
    const gid = el.dataset.gid;
    if (expire(gid)) { el.textContent = 'Live location is off'; return; }
    el.textContent = ShareGate.countdown(get(gid), Date.now()) || 'Live location is off';
  }, 1000);

  if (typeof LC !== 'undefined' && LC.cat) {
    const prevCat = LC.cat.bind(LC);
    LC.cat = function (el) { if (el && el.id === 'share-gate') return 'all'; return prevCat(el); };
  }
  if (typeof FF !== 'undefined' && FF.group) {
    const prev = FF.group;
    FF.group = function (gid, refresh) {
      prev.call(this, gid, refresh);
      try {
        const ov = UI.ovs.get('ffg');
        if (!ov) return;
        const body = ov.el.querySelector('.ob');
        if (body && !body.querySelector('#share-gate')) body.insertAdjacentHTML('afterbegin', panel(gid));
        const gate = body && body.querySelector('#share-gate');
        if (gate) { gate.dataset.gt = 'all'; gate.hidden = false; }
      } catch (e) {}
    };
  }

  if (typeof FF !== 'undefined' && FF.send) {
    const prevSend = FF.send;
    FF.send = async function (gid, k, obj) {
      const text = JSON.stringify(obj);
      if (window.shareAllow('grp:' + gid, k, text) == null) throw new Error('That item is off in What I share');
      return prevSend.call(this, gid, k, obj);
    };
  }
  if (typeof CH !== 'undefined' && CH.sendGroup) {
    const prev = CH.sendGroup;
    CH.sendGroup = async function (convKey, k, text, opt) {
      const allowed = window.shareAllow(convKey, k, text);
      if (allowed == null) throw new Error('That item is not turned on in What I share');
      return prev.call(this, convKey, k, allowed, opt);
    };
  }
  if (typeof LOC !== 'undefined' && LOC.setRule) {
    const prevRule = LOC.setRule.bind(LOC);
    LOC.setRule = function (key, mode, mins) {
      const gid = gidOf(key);
      if (gid && mode !== 'off' && !get(gid).live) { toast('Turn on live location in What I share first'); return; }
      return prevRule(key, mode, mins);
    };
  }
  if (typeof CH !== 'undefined' && CH.sendLive) {
    const prev = CH.sendLive;
    CH.sendLive = async function (key, payload) {
      if (key === 'fam' || (key && key.startsWith('grp:'))) {
        const allowed = window.shareAllow(key, 'live', JSON.stringify(payload));
        if (allowed == null) return;
      }
      return prev.call(this, key, payload);
    };
  }
})();
