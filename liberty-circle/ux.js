/* Phone UX fixes: one Bitchat entry, one location prompt, permissions after the first sheet. */
(function () {
  'use strict';
  const B = typeof BitchatLink !== 'undefined' ? BitchatLink : null;

  function store() {
    if (!B) return 'https://play.google.com/store/apps/details?id=com.bitchat.droid';
    return B.storeUrl(navigator.userAgent, navigator.platform, navigator.maxTouchPoints || 0);
  }
  function openBitchat() {
    const fallback = store();
    let left = false;
    const mark = () => { left = true; };
    document.addEventListener('visibilitychange', mark, { once: true });
    window.addEventListener('pagehide', mark, { once: true });
    try { location.href = (B && B.SCHEME) || 'bitchat://'; } catch (e) {}
    setTimeout(() => { if (!left && !document.hidden) location.href = fallback; }, 900);
  }
  window.openBitchat = openBitchat;

  function bitchatCard() {
    return `<div class="card2" id="bitchat-card"><h3>Bitchat</h3>
      <p class="sm">Mesh chat works offline over Bluetooth in the Bitchat app. Liberty Circle can't read those messages.</p>
      <div class="row"><button type="button" class="pri" data-ux="bitchat" id="open-bitchat">Open Bitchat</button></div></div>`;
  }

  if (typeof radioView === 'function') {
    radioView = function () { return bitchatCard(); };
  }
  const meshPane = () => {
    const el = document.getElementById('t-mesh');
    if (el) el.innerHTML = '<div class="in">' + bitchatCard() + '</div>';
  };
  if (typeof RENDER !== 'undefined') RENDER.mesh = meshPane;

  const prevShow = showTab;
  showTab = function (t, o) {
    if (t === 'mesh') { prevShow('chat', o); try { CH._seg = 'radio'; renderChat(); } catch (e) {} return; }
    return prevShow(t, o);
  };

  if (typeof FAV !== 'undefined' && FAV.CAT && FAV.CAT.radio) {
    FAV.CAT.radio = ['Weather radio', () => { if (typeof RADIO !== 'undefined') RADIO.open(); }];
  }

  const prevHome = renderHome;
  renderHome = function () {
    prevHome();
    const home = document.getElementById('t-home');
    if (!home) return;
    home.querySelectorAll('p.sm').forEach(p => {
      if (/Tap Locate me to see the way/.test(p.textContent || '')) p.remove();
    });
    const card = home.querySelector('.card2');
    if (card) {
      const h = card.querySelector('h3');
      if (h && /Where do I go/.test(h.textContent) && /Where am I/.test(card.textContent)) card.remove();
    }
    home.querySelectorAll('button.pri').forEach(b => {
      if (!/Check in/.test(b.textContent || '')) b.classList.remove('pri');
    });
    const locButtons = [...home.querySelectorAll('button')].filter(b => /Use my location|Turn on location/.test(b.textContent || ''));
    if (home.querySelector('[data-pl="locate"]') && locButtons.length) {
      locButtons.forEach(b => { const row = b.closest('.row') || b; row.hidden = true; });
    }
  };

  if (typeof TITLES !== 'undefined') { TITLES.ff = 'Family'; TITLES.plan = 'Plans'; }

  const prevSync = UI.sync.bind(UI);
  UI.sync = function () {
    prevSync();
    const b = document.getElementById('backbtn');
    if (b && A.ui && A.ui.tab === 'home' && !UI.topOv()) b.hidden = true;
  };

  const prevFF = FF.render.bind(FF);
  FF.render = function () {
    prevFF();
    const card = document.getElementById('fc-card');
    if (card) {
      const links = card.querySelector('p.xs');
      if (links) links.innerHTML = '<button type="button" class="link" data-fc="guide">How family circles work</button>';
    }
    const priv = document.querySelector('#t-ff .ffpriv');
    if (priv) priv.innerHTML = '<h3>Privacy on this device</h3><p class="sm">App lock, backup, permissions, and erase are in <b>Tools</b>.</p><div class="row"><button type="button" data-ux="tools">Open Tools</button></div>';
    const contacts = document.getElementById('trip-contacts');
    if (contacts) {
      const h = contacts.querySelector('h3');
      if (h) h.textContent = 'Saved contacts';
    }
    const create = document.getElementById('ff-create');
    if (create) { create.textContent = '+ New group'; create.classList.remove('pri'); }
    const fam = document.getElementById('t-ff');
    if (fam) fam.querySelectorAll('button.pri').forEach(b => {
      if (!/Start or join a family circle|\+ New group/.test(b.textContent || '')) b.classList.remove('pri');
    });
    if (fam && fam.querySelector('#fc-open')) {
      fam.querySelectorAll('button.pri').forEach(b => { if (b.id !== 'fc-open') b.classList.remove('pri'); });
    }
    const join = document.getElementById('ff-join');
    if (join) join.textContent = 'Join a group';
  };

  const prevAsm = ASM && ASM.setup;
  if (typeof ASM !== 'undefined' && ASM.setup) {
    ASM.setup = function () {
      prevAsm.call(this);
      const ov = document.getElementById('asmset');
      const title = ov && ov.querySelector('h2');
      if (title) title.textContent = 'Public profile';
    };
  }

  const prevReport = FAMC.openReport.bind(FAMC);
  FAMC.openReport = async function (gid) {
    await prevReport(gid);
    const box = document.getElementById('famcrep');
    if (box && /set a central place first/.test(box.textContent || '') && !box.querySelector('[data-famc="open"]')) {
      box.querySelector('.ob').insertAdjacentHTML('beforeend', '<div class="row"><button type="button" class="pri" data-famc="open" data-gid="">Set family place</button></div>');
    }
  };

  document.addEventListener('click', e => {
    const tools = e.target.closest && e.target.closest('[data-ux="tools"]');
    if (tools) { e.preventDefault(); showTab('more'); return; }
    const cams = e.target.closest && e.target.closest('[data-cam="near"]');
    if (cams && cams.closest('#maptools')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (typeof sheetOpen === 'function') sheetOpen('live');
      setTimeout(() => {
        const row = [...document.querySelectorAll('label')].find(l => /Traffic & city cams/.test(l.textContent || ''));
        if (row) row.scrollIntoView({ block: 'center' });
      }, 80);
      return;
    }
    const b = e.target.closest && e.target.closest('[data-ux="bitchat"], [data-sd="mtapp"]');
    if (!b) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    openBitchat();
  }, true);

  const mapCam = () => {
    const b = document.querySelector('#maptools [data-cam="near"]');
    if (b && b.textContent.trim() === 'Cams') b.textContent = 'Cameras';
  };
  const prevTb = typeof toolbarRender === 'function' ? toolbarRender : null;
  if (prevTb) toolbarRender = function () { prevTb(); mapCam(); };

  if (typeof PERM !== 'undefined' && PERM.maybeOnboard) {
    const prev = PERM.maybeOnboard.bind(PERM);
    PERM.maybeOnboard = async function () {
      if (typeof UI !== 'undefined' && UI.ovs && UI.ovs.size) { setTimeout(() => PERM.maybeOnboard(), 700); return; }
      return prev();
    };
  }

  /* The first-open permissions timer may already be queued. If a sheet is open, close our later sheet only after it. */
  const obs = new MutationObserver(() => {
    const perm = document.getElementById('perms');
    if (perm && UI.ovs) {
      const others = [...UI.ovs.keys()].filter(id => id !== 'perms');
      if (others.length) UI._rm('perms');
    }
    document.querySelectorAll('[data-sd="mesh"]').forEach(b => b.remove());
    document.querySelectorAll('[data-sd="copyc"]').forEach(b => {
      if (/Meshtastic/.test(b.textContent || '')) b.innerHTML = b.innerHTML.replace(/Meshtastic \/ BitChat|Meshtastic/g, 'Bitchat');
    });
    document.querySelectorAll('.ov p, .ov li, .ov td, #t-people p, #t-chat p').forEach(n => {
      if (!/Meshtastic/.test(n.textContent || '')) return;
      n.textContent = (n.textContent || '')
        .replace(/Radio: Meshtastic messages with no internet\. Needs a Meshtastic node \(see below\)\./, 'Radio: offline Bluetooth chat is in the Bitchat app. Liberty Circle cannot read those messages.')
        .replace(/Meshtastic/g, 'Bitchat');
    });
  });
  obs.observe(document.body, { childList: true, subtree: true });
})();
