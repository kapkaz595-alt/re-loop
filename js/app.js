(() => {
  'use strict';

  const C = window.RELOOP_CONFIG;
  const LS = { LANG: 'reloop_lang', CRED: 'reloop_cred' };
  const MAIN_CITIES = CITIES.slice(0, 8).map(c => c[0]);
  const PHONE_IN_TEXT = /(\d[\s().-]?){10,}/;
  const PHONE_OK = /^\+?[0-9][0-9 ()-]{8,18}[0-9]$/;

  const $ = id => document.getElementById(id);

  const state = {
    lang: 'kk',
    cred: null,          // {id, secret}
    tickets: null,
    tab: 'market',
    category: '',
    sort: 'new',
    favIds: new Set(),
    chatUnread: 0, chatLast: 0, chatMsgs: [], chatCtx: null, orders: [], clockOff: 0, order: null,
    favItems: [],
    market: [],
    marketOffset: 0,
    marketDone: false,
    marketSeq: 0,
    shop: { name: 'VELA', whatsapp: '', hot: '', hours: '', notice: '', faq: '' },
    home: { banners: [], cats: null, new: [], sale: [], rec: [] },
    specSel: {},
    sel: { c: '', s: '' },
    selItem: null,
    followIds: new Set(),
    followList: [],
    fans: 0,
    extra: {},           // 分享链接/相似商品里的详情缓存
    sentByItem: {},      // item_id -> request
    myItems: [],
    sent: [],
    draft: [],           // [{blob, url}]
    selectedPreset: 0,
    replyReqId: null,
    secretVisible: false
  };

  // ---------------- 工具 ----------------
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function t(key, vars) {
    let s = (I18N[state.lang] && I18N[state.lang][key]) || I18N.kk[key] || key;
    if (vars) Object.keys(vars).forEach(k => { s = s.split('{' + k + '}').join(vars[k]); });
    return s;
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function cityName(code, custom) {
    if (code === 'other' && custom) return custom;
    const idx = { kk: 1, ru: 2, zh: 3 }[state.lang];
    const c = CITIES.find(x => x[0] === code);
    return c ? c[idx] : (custom || code);
  }

  function locText(it) {
    const c = cityName(it.city, it.city_custom);
    return it.spot ? c + ' · ' + it.spot : c;
  }

  function timeAgo(d) {
    if (!d) return '';
    const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
    if (s < 120) return t('tJust');
    if (s < 3600) return t('tMin', { n: Math.floor(s / 60) });
    if (s < 86400) return t('tHour', { n: Math.floor(s / 3600) });
    if (s < 86400 * 30) return t('tDay', { n: Math.floor(s / 86400) });
    return t('tMonth', { n: Math.floor(s / 86400 / 30) });
  }
  function condTag(it) { return it.cond != null ? t('cond' + it.cond) : ''; }
  function negTag(it) { return it.negotiable != null ? t('neg' + it.negotiable) : ''; }

  function price(n) {
    return Number(n).toLocaleString('ru-RU') + ' ₸';
  }

  function telHref(p) { return 'tel:' + String(p).replace(/[^\d+]/g, ''); }

  function waHref(p) { return 'https://wa.me/' + String(p).replace(/\D/g, ''); }

  function safeImg(u) { return /^https:\/\//.test(u || '') ? u : ''; }

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.style.display = 'block';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.style.display = 'none'; }, 2600);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e2) {}
      ta.remove();
    }
    toast(t('copied'));
  }

  function showModal(id) { $(id).classList.add('show'); }
  function hideModal(id) { $(id).classList.remove('show'); }

  // ---------------- 接口 ----------------
  function headers() {
    const h = { 'Content-Type': 'application/json', apikey: C.SUPABASE_ANON_KEY };
    if (C.SUPABASE_ANON_KEY.startsWith('eyJ')) h.Authorization = 'Bearer ' + C.SUPABASE_ANON_KEY;
    return h;
  }

  async function rpc(name, params) {
    const r = await fetch(C.SUPABASE_URL + '/rest/v1/rpc/' + name, {
      method: 'POST', headers: headers(), body: JSON.stringify(params || {})
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  function authParams(extra) {
    if (!state.cred) throw new Error('NO_CRED');
    return Object.assign({ p_id: state.cred.id, p_secret: state.cred.secret }, extra || {});
  }

  // 统一处理账号错误；返回 true 表示有错误已处理
  function handleErr(res) {
    if (!res || !res.error) return false;
    const map = {
      LOCKED: 'locked', RATE_LIMIT: 'rateLimit', LIMIT: 'limitPublish',
      PHONE_IN_TEXT: 'phoneInText', BAD_PHONE: 'badPhone', NO_TICKETS: 'noTickets',
      BAD_INPUT: 'needTitlePrice', AUTH: 'recoverBad', BANNED: 'bannedMsg'
    };
    if (res.error === 'NEW_ID_LIMIT') toast(t('newIdLimit', { n: res.days || 30 }));
    else toast(t(map[res.error] || 'netError'));
    return true;
  }

  // ---------------- 地区 ----------------
  async function checkGeo() {
    try {
      const ctrl = new AbortController();
      setTimeout(() => ctrl.abort(), 5000);
      const r = await fetch(C.WORKER_URL + '/geo', { signal: ctrl.signal });
      const d = await r.json();
      return d.allowed !== false;
    } catch (e) {
      return true; // 网络问题不拦截
    }
  }

  // ---------------- 账号 ----------------
  // 账号在 3 个地方各存一份（localStorage / IndexedDB / Cookie），任何一份被清掉都能自动恢复
  const IDB = { db: null };
  function idbOpen() {
    return new Promise(res => {
      try {
        const rq = indexedDB.open('reloop', 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => res(null);
      } catch (e) { res(null); }
    });
  }
  async function idbGet() {
    try {
      IDB.db = IDB.db || await idbOpen();
      if (!IDB.db) return null;
      return await new Promise(res => {
        const r = IDB.db.transaction('kv').objectStore('kv').get('cred');
        r.onsuccess = () => res(r.result || null);
        r.onerror = () => res(null);
      });
    } catch (e) { return null; }
  }
  async function idbSet(v) {
    try {
      IDB.db = IDB.db || await idbOpen();
      if (IDB.db) IDB.db.transaction('kv', 'readwrite').objectStore('kv').put(v, 'cred');
    } catch (e) {}
  }
  function cookieGet() {
    try {
      const m = document.cookie.match(/(?:^|; )reloop_cred=([^;]+)/);
      return m ? decodeURIComponent(m[1]) : null;
    } catch (e) { return null; }
  }
  function cookieSet(v) {
    try {
      document.cookie = 'reloop_cred=' + encodeURIComponent(v) + '; max-age=315360000; path=/; SameSite=Lax; Secure';
    } catch (e) {}
  }
  function saveCred(c) {
    state.cred = c;
    const v = JSON.stringify({ id: c.id, secret: c.secret });
    lsSet(LS.CRED, v);
    cookieSet(v);
    idbSet(v);
  }
  async function loadSavedCred() {
    const cands = [lsGet(LS.CRED), cookieGet(), await idbGet()];
    for (const raw of cands) {
      try {
        const c = JSON.parse(raw);
        if (c && /^U\d{5,6}$/.test(c.id) && /^[A-Z0-9]{6}$/.test(c.secret)) return c;
      } catch (e) {}
    }
    return null;
  }

  function deviceKey() {
    let k = lsGet('reloop_dev') || cookieGetKey('reloop_dev');
    if (!/^[A-Za-z0-9]{16,40}$/.test(k || '')) {
      const a = new Uint8Array(12);
      (window.crypto || window.msCrypto).getRandomValues(a);
      k = Array.from(a, b => b.toString(36).padStart(2, '0')).join('').slice(0, 24);
    }
    try { localStorage.setItem('reloop_dev', k); } catch (e) {}
    try { document.cookie = 'reloop_dev=' + k + ';max-age=63072000;path=/;SameSite=Lax'; } catch (e) {}
    return k;
  }
  function cookieGetKey(n) {
    const m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)'));
    return m ? m[1] : '';
  }

  async function newProfile(auto) {
    const res = await rpc('create_profile', { p_device: deviceKey(), p_auto: !!auto });
    if (res.error) { handleErr(res); throw new Error(res.error); }
    saveCred({ id: res.id, secret: res.secret });
    state.tickets = res.tickets;
  }

  async function ensureAccount() {
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
    const c = await loadSavedCred();
    if (c) {
      state.cred = c;
      const res = await rpc('me', authParams());
      if (!res.error) { state.tickets = res.tickets; saveCred(c); return; }
      if (res.error === 'LOCKED') { toast(t('locked')); return; }
    }
    await newProfile(true);
  }

  function renderAccount() {
    renderInstall();
    if (!state.cred) return;
    $('headerUserId').textContent = state.cred.id;
    $('meTickets').textContent = state.tickets == null ? '–' : state.tickets;
    $('modalUserId').textContent = state.cred.id;
    $('modalTickets').textContent = state.tickets == null ? '–' : state.tickets;
    $('modalSecretCode').textContent = state.secretVisible ? state.cred.secret : '••••••';
    $('toggleSecretBtn').textContent = state.secretVisible ? t('hide') : t('show');
  }

  async function recover() {
    const id = $('recoverId').value.trim().toUpperCase();
    const code = $('recoverCode').value.trim().toUpperCase();
    if (!/^U\d{5,6}$/.test(id) || code.length !== 6) return toast(t('recoverBad'));
    const btn = $('recoverBtn');
    btn.disabled = true;
    try {
      const res = await rpc('me', { p_id: id, p_secret: code });
      if (res.error) return toast(res.error === 'LOCKED' ? t('locked') : t('recoverBad'));
      saveCred({ id: res.id, secret: code });
      state.tickets = res.tickets;
      $('recoverId').value = '';
      $('recoverCode').value = '';
      state.secretVisible = false;
      renderAccount();
      hideModal('accountModal');
      toast(t('recoverOk', { id: res.id }));
      await refreshMineData();
      renderMarketGrid();
    } catch (e) {
      toast(t('netError'));
    } finally {
      btn.disabled = false;
    }
  }



  /* ---------- 大图查看 ---------- */
  function openViewer(photos, start) {
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = '<div class="viewer-track">' + photos.map(s => '<div class="viewer-slide"><img src="' + esc(s) + '" alt="" /></div>').join('') + '</div>' +
      '<button type="button" class="viewer-close">✕</button>' + (photos.length > 1 ? '<span class="viewer-count"></span>' : '');
    document.body.appendChild(v);
    const tr = v.querySelector('.viewer-track'), cnt = v.querySelector('.viewer-count');
    tr.scrollLeft = start * tr.clientWidth;
    const upd = () => { if (cnt) cnt.textContent = (Math.round(tr.scrollLeft / tr.clientWidth) + 1) + '/' + photos.length; };
    upd(); tr.addEventListener('scroll', upd, { passive: true });
    v.addEventListener('click', () => v.remove());
  }

  /* ---------- 安装到屏幕 ---------- */
  let deferredInstall = null;
  const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
  function renderInstall() {
    const btn = $('installBtn'); if (!btn) return;
    let done = isStandalone();
    try { if (localStorage.getItem('reloop_installed') === '1') done = true; } catch (e) {}
    btn.disabled = done;
    btn.textContent = t(done ? 'installed' : 'installBtn');
    if (done) $('installHint').classList.add('hidden');
  }
  async function doInstall() {
    if (deferredInstall) {
      deferredInstall.prompt();
      try { const r = await deferredInstall.userChoice; if (r.outcome === 'accepted') markInstalled(); } catch (e) {}
      deferredInstall = null;
      return;
    }
    const h = $('installHint');
    h.textContent = t(isIos() ? 'installHintIos' : 'installHintAndroid');
    h.classList.remove('hidden');
  }
  function markInstalled() { try { localStorage.setItem('reloop_installed', '1'); } catch (e) {} renderInstall(); }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });
  window.addEventListener('appinstalled', markInstalled);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  const DLG = { kk: { ok: 'Иә', no: 'Жоқ' }, ru: { ok: 'Да', no: 'Отмена' }, zh: { ok: '确定', no: '取消' } };

  async function switchNewId() {
    if (!(await askConfirm(t('confirmNewId'), DLG[state.lang].ok, t('dlgCancel')))) return;
    try {
      await newProfile(false);
      state.secretVisible = false;
      renderAccount();
      hideModal('accountModal');
      toast(t('newIdOk', { id: state.cred.id }));
      await refreshMineData();
      renderMarketGrid();
    } catch (e) {
      if (!['RATE_LIMIT', 'NEW_ID_LIMIT', 'BANNED'].includes(e.message)) toast(t('netError'));
    }
  }

  function fillSimple(id, vals, label) {
    const s = $(id); const cur = s.value;
    s.innerHTML = '<option value="">' + esc(t('pickPh')) + '</option>' + vals.map(v => '<option value="' + v + '">' + esc(label(v)) + '</option>').join('');
    s.value = cur;
  }

  // ---------------- 语言 ----------------
  function applyLang() {
    setTimeout(renderInstall, 0);
    document.documentElement.lang = state.lang;
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = t(el.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-ph]').forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
    document.querySelectorAll('#langSeg button').forEach(b => b.classList.toggle('on', b.dataset.lang === state.lang));

    renderCats();
    renderHot();
    renderSections();
    renderMsgs();
    if (state.cred) renderFollows();
    fillSimple('pubCond', ['0', '1', '2', '3'], i => t('cond' + i));
    fillSimple('pubNeg', ['0', '1'], i => t('neg' + i));
    const cSel = $('pubCat');
    const cVal = cSel.value || 'w_top';
    const ci = { kk: 2, ru: 3, zh: 4 }[state.lang];
    cSel.innerHTML = CATS.map(c => `<option value="${c[0]}">${c[1]} ${esc(c[ci])}</option>`).join('');
    cSel.value = cVal;

    const fSel = $('cityFilter');
    const fVal = fSel.value;
    fSel.innerHTML = `<option value="">${esc(t('allKz'))}</option>` +
      CITIES.filter(c => MAIN_CITIES.includes(c[0]) || c[0] === 'other')
        .map(c => `<option value="${c[0]}">${esc(cityName(c[0]))}</option>`).join('');
    fSel.value = fVal;

    const pSel = $('pubCity');
    const pVal = pSel.value || 'astana';
    pSel.innerHTML = CITIES.map(c => `<option value="${c[0]}">${esc(cityName(c[0]))}</option>`).join('');
    pSel.value = pVal;

    renderPhotoSlots();
    renderAccount();
    renderMarketGrid();
    renderMine();
  }

  function renderCats() {
    const ci = { kk: 2, ru: 3, zh: 4 }[state.lang];
    const cnt = state.home.cats;
    // 只显示里面有商品的分类（选中的始终保留）
    const list = CATS.filter(c => !cnt || cnt[c[0]] > 0 || state.category === c[0]);
    $('catGrid').classList.toggle('hidden', !list.length);
    $('catGrid').innerHTML = list.map(c => `
      <button type="button" class="cat ${state.category === c[0] ? 'on' : ''}" data-cat="${c[0]}">
        <span class="cat-ico">${c[1]}</span><span class="cat-name">${esc(c[ci])}</span>
      </button>`).join('');
  }

  function renderHot() {
    const words = (state.shop.hot || '').split(/[,，、\n]/).map(s => s.trim()).filter(Boolean).slice(0, 8);
    $('hotRow').classList.toggle('hidden', !words.length);
    $('hotRow').innerHTML = words.map(k => `<button type="button" data-kw="${esc(k)}">${esc(k)}</button>`).join('');
  }

  // ---------------- 首页：横幅 / 分块 ----------------
  let bannerTimer = null;
  function renderBanners() {
    const bs = state.home.banners.map(b => Object.assign({}, b, { image: safeImg(b.image) })).filter(b => b.image);
    clearInterval(bannerTimer);
    $('bannerBox').classList.toggle('hidden', !bs.length);
    if (!bs.length) return;
    $('bannerTrack').innerHTML = bs.map((b, i) => `<div class="b-slide" data-bi="${i}"><img src="${esc(b.image)}" alt="" /></div>`).join('');
    $('bannerDots').innerHTML = bs.length > 1 ? bs.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('') : '';
    const tr = $('bannerTrack');
    tr.scrollLeft = 0;
    tr._bs = bs;
    tr.onscroll = () => {
      const i = Math.round(tr.scrollLeft / tr.clientWidth);
      document.querySelectorAll('#bannerDots i').forEach((d, k) => d.classList.toggle('on', k === i));
    };
    if (bs.length > 1) {
      bannerTimer = setInterval(() => {
        if (document.hidden || $('view-market').classList.contains('hidden')) return;
        const i = (Math.round(tr.scrollLeft / tr.clientWidth) + 1) % bs.length;
        tr.scrollTo({ left: i * tr.clientWidth, behavior: 'smooth' });
      }, 4000);
    }
  }

  function renderSections() {
    const blocks = [['rec', 'secRec'], ['sale', 'secSale'], ['new', 'secNew']]
      .filter(([k]) => state.home[k] && state.home[k].length)
      .map(([k, title]) => `
        <div class="sec">
          <div class="sec-title">${esc(t(title))}</div>
          <div class="hscroll">${state.home[k].map(cardHtml).join('')}</div>
        </div>`);
    $('homeSections').innerHTML = blocks.join('');
  }

  function updateHomeVisibility() {
    const filtered = !!(state.category || $('searchInput').value.trim());
    $('homeSections').classList.toggle('hidden', filtered);
    $('allTitle').classList.toggle('hidden', filtered || !($('homeSections').innerHTML.trim()));
    $('bannerBox').classList.toggle('hidden', filtered || !state.home.banners.length);
  }

  async function loadHome() {
    try {
      const d = await rpc('home_data');
      if (!d || d.error) return;
      state.home = { banners: d.banners || [], cats: d.cats || {}, new: d.new || [], sale: d.sale || [], rec: d.rec || [] };
      ['new', 'sale', 'rec'].forEach(k => state.home[k].forEach(x => { state.extra[x.id] = x; }));
      renderBanners(); renderCats(); renderSections(); updateHomeVisibility();
    } catch (e) {}
  }

  async function openItemById(id) {
    const known = state.market.find(x => x.id === id) || state.favItems.find(x => x.id === id) || state.extra[id];
    if (known) return openItemDetail(id);
    try {
      const d = await rpc('item_detail', { p_item: id, p_count: false });
      if (!d || d.error) return toast(t('netError'));
      state.extra[d.id] = d;
      openItemDetail(d.id);
    } catch (e) {}
  }

  function renderMsgs() {
    const s = state.shop;
    $('noticePanel').classList.toggle('hidden', !s.notice);
    $('noticeTxt').textContent = s.notice || '';
    $('hoursTxt').classList.toggle('hidden', !s.hours);
    $('hoursTxt').textContent = s.hours ? '🕒 ' + t('hoursLabel') + '：' + s.hours : '';
    const blocks = (s.faq || '').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
    $('faqPanel').classList.toggle('hidden', !blocks.length);
    $('faqList').innerHTML = blocks.map(b => {
      const lines = b.split('\n');
      return `<details class="faq"><summary>${esc(lines[0])}</summary><p>${esc(lines.slice(1).join('\n'))}</p></details>`;
    }).join('');
  }

  // ---------------- 标签页 ----------------
  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tab-item').forEach(el => el.classList.toggle('active', el.dataset.tab === tab));
    ['market', 'fav', 'publish', 'msgs', 'mine'].forEach(v => $('view-' + v).classList.toggle('hidden', v !== tab));
    window.scrollTo({ top: 0 });
    if (tab === 'mine' || tab === 'msgs') refreshMineData();
    if (tab === 'msgs') loadOrders();
    if (tab === 'fav') refreshFavs();
  }

  // ---------------- 广场 ----------------
  async function loadMarket(reset) {
    const seq = ++state.marketSeq;
    if (reset) { state.market = []; state.marketOffset = 0; state.marketDone = false; }
    const grid = $('marketGrid');
    if (reset) grid.innerHTML = `<div class="center-note"><div class="spinner"></div>${esc(t('loading'))}</div>`;
    $('loadMoreBtn').disabled = true;
    try {
      const rows = await rpc('get_market', {
        p_city: $('cityFilter').value,
        p_kw: $('searchInput').value.trim(),
        p_offset: state.marketOffset,
        p_category: state.category,
        p_sort: state.sort
      });
      if (seq !== state.marketSeq) return;
      state.market = state.market.concat(rows);
      state.marketOffset += rows.length;
      state.marketDone = rows.length < 20;
      renderMarketGrid();
    } catch (e) {
      if (seq !== state.marketSeq) return;
      grid.innerHTML = `<div class="center-note">${esc(t('netError'))}</div>`;
    } finally {
      $('loadMoreBtn').disabled = false;
    }
  }

  function priceBlock(it) {
    const o = it.orig_price && it.orig_price > it.price ? ` <s class="orig">${price(it.orig_price)}</s>` : '';
    return price(it.price) + o;
  }
  function cardHtml(it) {
    const img = safeImg(it.photos && it.photos[0]);
    const n = (it.photos || []).length;
    const sold = it.stock === 0;
    const low = it.stock != null && it.stock > 0 && it.stock <= 5;
    return `
        <div class="item-card" data-item="${esc(it.id)}">
          <div class="item-thumb">
            ${img ? `<img src="${esc(img)}" alt="" loading="lazy" />` : '<span class="thumb-placeholder">📦</span>'}
            ${n > 1 ? `<span class="photo-count-tag">${n} 📷</span>` : ''}
            ${sold ? `<span class="sold-tag">${esc(t('soldOut'))}</span>` : ''}
          </div>
          <div class="item-body">
            <div class="item-title">${esc(it.title)}</div>
            <div>
              <div class="item-price">${priceBlock(it)}</div>
              ${low ? `<div class="item-sub"><span style="color:#D4380D;">${esc(t('stockLeft', { n: it.stock }))}</span></div>` : ''}
            </div>
          </div>
        </div>`;
  }

  async function refreshFavs() {
    if (!state.cred) return;
    try {
      const res = await rpc('my_favs', authParams());
      if (res.error) return;
      state.favItems = res.items;
      state.favIds = new Set(res.items.map(x => x.id));
      renderFavs();
      updateFavBtn();
    } catch (e) { /* 静默 */ }
  }

  function renderFavs() {
    $('favGrid').innerHTML = state.favItems.length
      ? state.favItems.map(cardHtml).join('')
      : `<div class="center-note"><div style="font-size:30px;margin-bottom:6px;">⭐</div><div style="font-size:13px;line-height:1.5;">${esc(t('noFav'))}</div></div>`;
  }

  function updateFavBtn() {
    const on = state.detailOpen && state.favIds.has(state.detailOpen);
    $('detailFav').textContent = on ? '♥' : '♡';
    $('detailFav').classList.toggle('on', !!on);
    const bf = $('barFav');
    if (bf) { bf.classList.toggle('on', !!on); const sv = bf.querySelector('svg'); if (sv) sv.setAttribute('fill', on ? 'currentColor' : 'none'); const sm = bf.querySelector('small'); if (sm) sm.textContent = t(on ? 'favedBtn' : 'favBtn'); }
  }

  async function toggleFav() {
    const id = state.detailOpen;
    if (!id) return;
    const btn = $('detailFav');
    btn.disabled = true;
    try {
      const res = await rpc('toggle_fav', authParams({ p_item: id }));
      if (res.error === 'LIMIT') return toast(t('favLimit'));
      if (handleErr(res)) return;
      if (res.fav) {
        state.favIds.add(id);
        const it = state.market.find(x => x.id === id) || state.favItems.find(x => x.id === id);
        if (it && !state.favItems.some(x => x.id === id)) state.favItems.unshift(it);
      } else {
        state.favIds.delete(id);
        state.favItems = state.favItems.filter(x => x.id !== id);
      }
      toast(t(res.fav ? 'favOn' : 'favOff'));
      renderFavs();
      updateFavBtn();
    } catch (e) {
      toast(t('netError'));
    } finally {
      btn.disabled = false;
    }
  }

  function renderMarketGrid() {
    const grid = $('marketGrid');
    if (state.marketSeq === 0) return;
    if (!state.market.length) {
      grid.innerHTML = `
        <div class="center-note">
          <div style="font-size:30px;margin-bottom:6px;">🔍</div>
          <div style="font-size:14px;font-weight:700;">${esc(t('emptyMarket'))}</div>
          <div style="font-size:12px;color:var(--muted);margin-top:4px;">${esc(t('emptyMarketSub'))}</div>
        </div>`;
      $('loadMoreBtn').classList.add('hidden');
      return;
    }
    grid.innerHTML = state.market.map(cardHtml).join('');
    $('loadMoreBtn').classList.toggle('hidden', state.marketDone);
  }

  // ---------------- 详情 / 买家请求 ----------------
  function openItemDetail(itemId, refresh) {
    const it = state.market.find(x => x.id === itemId) || state.favItems.find(x => x.id === itemId) || state.extra[itemId];
    if (!it) return;
    const me = state.cred && state.cred.id;
    const req = state.sentByItem[it.id];
    const presets = PRESETS[state.lang];
    const photos = (it.photos || []).map(safeImg).filter(Boolean);
    const cat = CATS.find(c => c[0] === it.category);
    const ci = { kk: 2, ru: 3, zh: 4 }[state.lang];

    const sold = it.stock === 0;
    const specs = (Array.isArray(it.specs) ? it.specs : []).filter(s => s && s.n && Array.isArray(s.v) && s.v.length);
    state.specSel = {};
    const vars = Array.isArray(it.variants) ? it.variants : [];
    const colors = [...new Set(vars.map(v => v.c || '').filter(Boolean))];
    const sizes = [...new Set(vars.map(v => v.s || '').filter(Boolean))];
    state.sel = { c: colors.length === 1 ? colors[0] : '', s: sizes.length === 1 ? sizes[0] : '' };
    state.selItem = it;
    const detailImgs = (it.detail_imgs || []).map(safeImg).filter(Boolean);
    const sizeImg = safeImg(it.size_img);
    const info = (Array.isArray(it.info) ? it.info : []).filter(x => x && x.n && x.v);
    const stockTxt = it.stock == null ? '' : (sold ? t('soldOut') : (it.stock <= 10 ? t('stockLeft', { n: it.stock }) : t('inStock', { n: it.stock })));
    const disc = it.orig_price && it.orig_price > it.price ? Math.round((1 - it.price / it.orig_price) * 100) : 0;
    const bar = `<button type="button" class="bar-ico" id="barFav" data-act="barfav"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20.5s-8-4.7-8-10.6A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 8 2.3c0 5.9-8 10.6-8 10.6z"/></svg><small>${esc(t('favBtn'))}</small></button>
      <button type="button" class="bar-ico" data-act="cs"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/><path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" stroke-width="2.4"/></svg><small>${esc(t('csBtn'))}</small></button>
      ${sold
        ? `<button type="button" class="btn bar-main bar-wait" disabled>${esc(t('soldOut'))}</button>`
        : `<button type="button" class="btn btn-primary bar-main" data-act="order" data-id="${esc(it.id)}">${esc(t('orderBtn'))}</button>`}`;

    const gallery = photos.length
      ? `<div class="d-gallery" id="dGallery">${photos.map(src => `<img src="${esc(src)}" alt="" />`).join('')}</div>
         ${photos.length > 1 ? `<span class="d-count" id="dCount">1/${photos.length}</span>` : ''}`
      : `<div class="d-gallery d-empty">📦</div>`;

    $('itemModalBody').innerHTML = `
      <div class="d-hero">${gallery}</div>
      <div class="d-price"><span class="d-price-n" id="dPriceN">${price(it.price)}${it.orig_price && it.orig_price > it.price ? ` <s class="d-orig">${price(it.orig_price)}</s>` : ''}${disc >= 5 ? ` <span class="d-disc">-${disc}%</span>` : ''}</span><span class="d-price-r" id="dStockTxt">${esc(stockTxt)}</span></div>
      <div class="d-card d-main">
        <div class="d-title">${esc(it.title)}</div>
        <div class="d-chips">${cat ? `<span>${cat[1]} ${esc(cat[ci])}</span>` : ''}</div>
        <div class="d-stats" id="dStats">${it.views != null ? '👁 ' + esc(t('stViews', { n: it.views })) : ''}</div>
      </div>
      ${vars.length ? `<div class="d-card" id="dVars">
        ${colors.length ? `<div class="spec-group"><div class="d-h">${esc(t('colorLabel'))}</div><div id="dColors">${colors.map(c => `<button type="button" class="preset-chip" data-vc="${esc(c)}">${esc(c)}</button>`).join('')}</div></div>` : ''}
        ${sizes.length ? `<div class="spec-group"><div class="d-h" style="display:flex;justify-content:space-between;align-items:center;"><span>${esc(t('sizeLabel'))}</span>${sizeImg ? `<button type="button" class="size-link" data-act="sizechart">📏 ${esc(t('sizeChart'))}</button>` : ''}</div><div id="dSizes">${sizes.map(s => `<button type="button" class="preset-chip" data-vs="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>` : ''}
      </div>` : ''}
      ${info.length ? `<div class="d-card"><div class="d-h">${esc(t('infoTitle'))}</div>${info.map(x => `<div class="d-info"><span>${esc(x.n)}</span><b>${esc(x.v)}</b></div>`).join('')}</div>` : ''}
      ${specs.length ? `<div class="d-card" id="dSpecs">${specs.map((s, gi) => `
        <div class="spec-group">
          <div class="d-h">${esc(s.n)}</div>
          <div>${s.v.map((v, vi) => `<button type="button" class="preset-chip" data-spec="${gi}" data-val="${vi}">${esc(v)}</button>`).join('')}</div>
        </div>`).join('')}</div>` : ''}
      <div class="d-card">
        <div class="d-h">${esc(t('descTitle'))}</div>
        <p class="d-desc">${esc(it.descr || t('noDesc'))}</p>
      </div>
      ${detailImgs.length ? `<div class="d-card" style="padding:0;overflow:hidden;"><div class="d-h" style="padding:14px 14px 8px;">${esc(t('detailTitle'))}</div><div class="d-long" id="dLong">${detailImgs.map(s => `<img src="${esc(s)}" alt="" loading="lazy" />`).join('')}</div></div>` : ''}
      <div class="d-card d-shop">
        <div style="font-weight:800;font-size:14px;">🏬 ${esc(state.shop.name)}</div>
        <div class="d-stats" style="margin-top:4px;">${esc(t('shopTip'))}</div>
      </div>
      <div id="dSimilar"></div>`;
    $('detailBar').innerHTML = bar;
    updateFavBtn();
    refreshVariantUI();
    const lg = $('dLong');
    if (lg) lg.addEventListener('click', e => {
      if (e.target.tagName === 'IMG') openViewer(detailImgs, Array.from(lg.children).indexOf(e.target));
    });

    const g = $('dGallery');
    if (g && $('dCount')) {
      g.addEventListener('scroll', () => {
        const i = Math.round(g.scrollLeft / g.clientWidth) + 1;
        $('dCount').textContent = i + '/' + photos.length;
      }, { passive: true });
    }

    if (g && photos.length) {
      g.addEventListener('click', e => {
        if (e.target.tagName !== 'IMG') return;
        openViewer(photos, Math.round(g.scrollLeft / g.clientWidth));
      });
    }

    $('itemModal').classList.add('show');
    document.body.classList.add('noscroll');
    if (!refresh) {
      $('itemModalBody').scrollTop = 0;
      try { history.pushState({ detail: itemId }, ''); state.detailPushed = true; } catch (e) {}
    }
    state.detailOpen = itemId;
    updateFavBtn();
    loadDetailExtra(it);
  }

  // 详情页补充：浏览数（只在本次访问首次计数）、收藏/咨询数、卖家信息、相似商品
  async function loadDetailExtra(it) {
    state.detailExtraFor = it.id;
    const own = state.cred && it.owner_id === state.cred.id;
    let count = false;
    try {
      const seen = JSON.parse(sessionStorage.getItem('reloop_seen') || '[]');
      if (!own && !seen.includes(it.id)) { count = true; seen.push(it.id); sessionStorage.setItem('reloop_seen', JSON.stringify(seen.slice(-200))); }
    } catch (e) { count = !own; }
    try {
      const d = await rpc('item_detail', { p_item: it.id, p_count: count });
      if (d && !d.error && state.detailOpen === it.id) {
        const parts = ['👁 ' + t('stViews', { n: d.views }), '⭐ ' + t('stFavs', { n: d.fav_count })];
        if ($('dStats')) $('dStats').textContent = parts.join(' · ');
      }
    } catch (e) {}
    try {
      const list = await rpc('get_market', { p_city: '', p_kw: '', p_offset: 0, p_category: it.category || '', p_sort: 'new' });
      const sim = (Array.isArray(list) ? list : []).filter(x => x.id !== it.id).slice(0, 6);
      sim.forEach(x => { state.extra[x.id] = x; });
      if (sim.length && state.detailOpen === it.id && $('dSimilar')) {
        $('dSimilar').innerHTML = `<div class="d-h" style="margin:14px 14px 6px;">${esc(t('similarTitle'))}</div><div class="grid" style="padding:0 10px 14px;">${sim.map(cardHtml).join('')}</div>`;
      }
    } catch (e) {}
  }

  // 颜色 × 尺码：可选状态、价格、库存提示
  function variantOf(it, c, s) {
    return (it.variants || []).find(v => (v.c || '') === (c || '') && (v.s || '') === (s || ''));
  }
  function refreshVariantUI() {
    const it = state.selItem;
    if (!it || !Array.isArray(it.variants) || !it.variants.length) return;
    const { c, s } = state.sel;
    const ok = (v) => (v.stock || 0) > 0;
    document.querySelectorAll('#dColors [data-vc]').forEach(b => {
      const has = it.variants.some(v => (v.c || '') === b.dataset.vc && (!s || (v.s || '') === s) && ok(v));
      b.classList.toggle('selected', b.dataset.vc === c);
      b.classList.toggle('disabled', !has);
    });
    document.querySelectorAll('#dSizes [data-vs]').forEach(b => {
      const has = it.variants.some(v => (v.s || '') === b.dataset.vs && (!c || (v.c || '') === c) && ok(v));
      b.classList.toggle('selected', b.dataset.vs === s);
      b.classList.toggle('disabled', !has);
    });
    const colors = new Set(it.variants.map(v => v.c || '').filter(Boolean));
    const sizes = new Set(it.variants.map(v => v.s || '').filter(Boolean));
    const complete = (!colors.size || c) && (!sizes.size || s);
    const v = complete ? variantOf(it, c, s) : null;
    const base = v ? it.price + (Number(v.add) || 0) : it.price;
    const disc = it.orig_price && it.orig_price > base ? Math.round((1 - base / it.orig_price) * 100) : 0;
    if ($('dPriceN')) $('dPriceN').innerHTML = price(base) + (it.orig_price && it.orig_price > base ? ` <s class="d-orig">${price(it.orig_price)}</s>` : '') + (disc >= 5 ? ` <span class="d-disc">-${disc}%</span>` : '');
    const n = v ? (v.stock || 0) : it.stock;
    if ($('dStockTxt')) $('dStockTxt').textContent = n == null ? '' : (n === 0 ? t('soldOut') : (n <= 10 ? t('stockLeft', { n }) : t('inStock', { n })));
  }

  function buyViaWhatsApp(id) {
    const it = state.market.find(x => x.id === id) || state.favItems.find(x => x.id === id) || state.extra[id];
    if (!it) return;
    if (!state.shop.whatsapp) return toast(t('waMissing'));
    const lines = [];
    let unit = it.price;
    const vars = Array.isArray(it.variants) ? it.variants : [];
    if (vars.length) {
      const hasC = vars.some(v => v.c), hasS = vars.some(v => v.s);
      if (hasC && !state.sel.c) return toast(t('pickSpec', { n: t('colorLabel') }));
      if (hasS && !state.sel.s) return toast(t('pickSpec', { n: t('sizeLabel') }));
      const v = variantOf(it, state.sel.c, state.sel.s);
      if (!v || !(v.stock > 0)) return toast(t('soldOut'));
      unit = it.price + (Number(v.add) || 0);
      if (state.sel.c) lines.push(t('colorLabel') + ': ' + state.sel.c);
      if (state.sel.s) lines.push(t('sizeLabel') + ': ' + state.sel.s);
    } else {
      const specs = (Array.isArray(it.specs) ? it.specs : []).filter(s => s && s.n && Array.isArray(s.v) && s.v.length);
      for (let gi = 0; gi < specs.length; gi++) {
        const vi = state.specSel[gi];
        if (vi == null) return toast(t('pickSpec', { n: specs[gi].n }));
        lines.push(specs[gi].n + ': ' + specs[gi].v[vi]);
      }
    }
    const link = location.origin + location.pathname + '?item=' + it.id;
    const msg = [t('waHello'), it.title, ...lines, price(unit), link].join('\n');
    const url = 'https://wa.me/' + state.shop.whatsapp + '?text=' + encodeURIComponent(msg);
    const w = window.open(url, '_blank');
    if (!w) location.href = url;
  }
  function waChatUrl() {
    return state.shop.whatsapp ? 'https://wa.me/' + state.shop.whatsapp + '?text=' + encodeURIComponent(t('waHello')) : '';
  }
  async function loadShop() {
    try {
      const s = await rpc('shop_info');
      if (s && !s.error) {
        state.shop = { name: s.name || 'VELA', whatsapp: s.whatsapp || '', hot: s.hot || '', hours: s.hours || '', notice: s.notice || '', faq: s.faq || '' };
        renderHot(); renderMsgs();
        const bt = document.querySelector('.brand-txt');
        if (bt && bt.firstChild) bt.firstChild.textContent = state.shop.name;
        document.title = state.shop.name;
        const a = $('waChatBtn');
        if (a) { a.href = waChatUrl() || '#'; a.classList.toggle('hidden', !state.shop.whatsapp); }
      }
    } catch (e) {}
  }

  function followBtnHtml(id) {
    const on = state.followIds.has(id);
    return `<button type="button" class="btn-follow ${on ? 'on' : ''}" data-act="follow" data-seller="${esc(id)}">${esc(t(on ? 'followingBtn' : 'followBtn'))}</button>`;
  }
  function syncFollowBtns() {
    document.querySelectorAll('[data-act="follow"]').forEach(b => {
      const on = state.followIds.has(b.dataset.seller);
      b.classList.toggle('on', on);
      b.textContent = t(on ? 'followingBtn' : 'followBtn');
    });
  }

  async function refreshFollows() {
    if (!state.cred) return;
    try {
      const res = await rpc('my_follows', authParams());
      if (res.error) return;
      state.followList = res.following;
      state.followIds = new Set(res.following.map(x => x.id));
      state.fans = res.followers;
      renderFollows();
      syncFollowBtns();
    } catch (e) {}
  }
  function renderFollows() {
    $('fansTxt').textContent = t('myFans', { n: state.fans });
    $('followList').innerHTML = state.followList.length
      ? state.followList.map(f => `
        <div class="follow-row" data-seller="${esc(f.id)}">
          <span class="me-avatar" style="width:36px;height:36px;font-size:18px;">👤</span>
          <span style="flex:1;min-width:0;"><b>${esc(f.id)}</b><br><small style="color:var(--sub);">${esc(t('itemsN', { n: f.items }))} · ${esc(t('followersN', { n: f.followers }))}</small></span>
          <span style="color:var(--muted);">›</span>
        </div>`).join('')
      : `<div class="center-note" style="padding:12px 0;">${esc(t('noFollow'))}</div>`;
  }

  async function toggleFollow(sellerId, btn) {
    if (!state.cred) return;
    if (btn) btn.disabled = true;
    try {
      const res = await rpc('toggle_follow', authParams({ p_seller: sellerId }));
      if (handleErr(res)) return;
      if (res.following) state.followIds.add(sellerId); else state.followIds.delete(sellerId);
      syncFollowBtns();
      document.querySelectorAll('.f-count[data-f="' + sellerId + '"]').forEach(el => { el.textContent = t('followersN', { n: res.followers }); });
      refreshFollows();
    } catch (e) { toast(t('netError')); }
    finally { if (btn) btn.disabled = false; }
  }

  async function openSeller(id) {
    const box = $('sellerBody');
    box.innerHTML = '<div class="boot"><div class="spinner"></div></div>';
    $('sellerPage').classList.add('show');
    try { history.pushState({ seller: id }, ''); state.sellerPushed = true; } catch (e) {}
    try {
      const p = state.cred ? { p_seller: id, p_id: state.cred.id, p_secret: state.cred.secret } : { p_seller: id };
      const d = await rpc('seller_page', p);
      if (!d || d.error) { box.innerHTML = '<div class="center-note">' + esc(t('noSellerItems')) + '</div>'; return; }
      if (d.following) state.followIds.add(d.id); else if (state.cred) state.followIds.delete(d.id);
      d.items.forEach(x => { state.extra[x.id] = x; });
      const days = Math.max(1, Math.floor((Date.now() - new Date(d.since).getTime()) / 86400000));
      const own = state.cred && d.id === state.cred.id;
      box.innerHTML = `
        <div class="seller-head">
          <span class="me-avatar" style="width:64px;height:64px;font-size:32px;">👤</span>
          <div style="flex:1;min-width:0;">
            <div style="font-size:20px;font-weight:900;">${esc(d.id)}</div>
            <div class="d-stats" style="margin-top:4px;">${esc(t('sSince', { n: days }))} · ${esc(t('itemsN', { n: d.items.length }))}</div>
            <div class="d-stats" style="margin-top:2px;"><span class="f-count" data-f="${esc(d.id)}">${esc(t('followersN', { n: d.followers }))}</span></div>
          </div>
          ${own ? '' : followBtnHtml(d.id)}
        </div>
        <div class="d-h" style="margin:14px 14px 8px;">${esc(t('sellerItemsTitle'))}</div>
        ${d.items.length ? `<div class="grid" id="sellerGrid" style="padding:0 10px 20px;">${d.items.map(cardHtml).join('')}</div>` : `<div class="center-note">${esc(t('noSellerItems'))}</div>`}`;
    } catch (e) { box.innerHTML = '<div class="center-note">' + esc(t('netError')) + '</div>'; }
  }
  function closeSeller(viaBack) {
    if (!$('sellerPage').classList.contains('show')) return;
    $('sellerPage').classList.remove('show');
    if (!viaBack && state.sellerPushed) { state.sellerPushed = false; try { history.back(); } catch (e) {} }
    else state.sellerPushed = false;
  }

  async function reportItem(id) {
    const labels = [0, 1, 2, 3, 4].map(i => t('rep' + i));
    const idx = await askChoice(t('reportTitle'), labels, t('dlgCancel'));
    if (idx < 0) return;
    try {
      const res = await rpc('report_item', authParams({ p_item: id, p_reason: idx }));
      if (handleErr(res)) return;
      toast(t('reportOk'));
    } catch (e) { toast(t('netError')); }
  }

  async function shareItem() {
    const id = state.detailOpen; if (!id) return;
    const url = location.origin + location.pathname + '?item=' + id;
    const it = state.market.find(x => x.id === id) || state.favItems.find(x => x.id === id) || state.extra[id];
    try {
      if (navigator.share) { await navigator.share({ title: it ? it.title : 'VELA', url }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    copyText(url);
  }

  // 关闭详情页。viaBack=true 表示由浏览器返回键触发（历史记录已经退回）
  function closeDetail(viaBack) {
    if (!$('itemModal').classList.contains('show')) return;
    $('itemModal').classList.remove('show');
    document.body.classList.remove('noscroll');
    state.detailOpen = null;
    if (!viaBack && state.detailPushed) { state.detailPushed = false; try { history.back(); } catch (e) {} }
    else state.detailPushed = false;
  }

  async function sendRequest(itemId, btn) {
    btn.disabled = true;
    try {
      const res = await rpc('send_request', authParams({ p_item: itemId, p_preset: state.selectedPreset }));
      if (res.error === 'LIMIT') return toast(t('reqLimit'));
      if (res.error === 'NOT_FOUND') { closeDetail(); return loadMarket(true); }
      if (handleErr(res)) return;
      toast(t('reqOk'));
      state.sentByItem[itemId] = { item_id: itemId, preset: state.selectedPreset, seller_phone: null };
      openItemDetail(itemId, true);
      renderMarketGrid();
      refreshMineData();
    } catch (e) {
      toast(t('netError'));
    } finally {
      btn.disabled = false;
    }
  }

  // ---------------- 发布 ----------------
  function renderPhotoSlots() {
    $('photoLabel').textContent = t('photos', { n: state.draft.length });
    let html = state.draft.map((p, i) => `
      <div class="photo-slot" data-remove="${i}">
        <img src="${p.url}" alt="" />
        <span class="photo-del-badge">✕</span>
      </div>`).join('');
    if (state.draft.length < 5) {
      html += `<div class="photo-slot" data-act="addPhoto"><span style="font-size:16px;">+</span><span>${esc(t('add'))}</span></div>`;
    }
    $('photoGrid').innerHTML = html;
  }

  function compressImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const max = 1280;
        let w = img.naturalWidth, h = img.naturalHeight;
        if (w > max || h > max) {
          const s = max / Math.max(w, h);
          w = Math.round(w * s); h = Math.round(h * s);
        }
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        const done = b => b ? resolve(b) : reject(new Error('blob'));
        cv.toBlob(b => {
          if (b && b.type === 'image/webp') return done(b);
          cv.toBlob(done, 'image/jpeg', 0.82);
        }, 'image/webp', 0.8);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('img')); };
      img.src = url;
    });
  }

  async function handlePhotos(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (state.draft.length + files.length > 5) toast(t('max5'));
    for (const f of files.slice(0, 5 - state.draft.length)) {
      try {
        const blob = await compressImage(f);
        state.draft.push({ blob, url: URL.createObjectURL(blob) });
        renderPhotoSlots();
      } catch (err) {
        toast(t('imgFail'));
      }
    }
  }

  async function uploadPhoto(blob) {
    const r = await fetch(C.WORKER_URL + '/upload', {
      method: 'POST',
      headers: { 'Content-Type': blob.type, 'X-User-Id': state.cred.id, 'X-Secret': state.cred.secret },
      body: blob
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.url) throw new Error(d.error || 'upload');
    return d.url;
  }

  async function submitItem() {
    const title = $('pubTitle').value.trim();
    const priceVal = Math.floor(Number($('pubPrice').value));
    const city = $('pubCity').value;
    const custom = $('pubCustomCity').value.trim();
    const spot = $('pubSpot').value.trim();
    const desc = $('pubDesc').value.trim();

    if (title.length < 2 || !priceVal || priceVal <= 0) return toast(t('needTitlePrice'));
    if (city === 'other' && !custom) return toast(t('needCustomCity'));
    if (PHONE_IN_TEXT.test(title + ' ' + desc + ' ' + spot)) return toast(t('phoneInText'));

    const btn = $('publishBtn');
    btn.disabled = true;
    try {
      const urls = [];
      for (let i = 0; i < state.draft.length; i++) {
        btn.textContent = t('uploading', { a: i + 1, b: state.draft.length });
        urls.push(await uploadPhoto(state.draft[i].blob));
      }
      btn.textContent = t('publishing');
      const res = await rpc('create_item', authParams({
        p_title: title, p_price: priceVal, p_city: city,
        p_city_custom: city === 'other' ? custom : null,
        p_spot: spot, p_descr: desc, p_photos: urls,
        p_category: $('pubCat').value,
        p_cond: $('pubCond').value === '' ? null : Number($('pubCond').value),
        p_negotiable: $('pubNeg').value === '' ? null : Number($('pubNeg').value)
      }));
      if (handleErr(res)) return;

      ['pubTitle', 'pubPrice', 'pubSpot', 'pubCustomCity', 'pubDesc', 'pubCond', 'pubNeg'].forEach(id => { $(id).value = ''; });
      state.draft.forEach(p => URL.revokeObjectURL(p.url));
      state.draft = [];
      renderPhotoSlots();
      toast(t('publishOk'));
      switchTab('mine');
    } catch (e) {
      toast(e.message === 'REGION' ? t('geoTitle') : t('netError'));
    } finally {
      btn.disabled = false;
      btn.textContent = t('publishBtn');
    }
  }

  // ---------------- 我的 ----------------
  async function refreshMineData() {
    if (!state.cred) return;
    try {
      const [a, b] = await Promise.all([rpc('my_items', authParams()), rpc('my_sent', authParams())]);
      if (a.error || b.error) return;
      state.myItems = a.items;
      state.sent = b.items;
      state.sentByItem = {};
      state.sent.forEach(r => { state.sentByItem[r.item_id] = r; });
      renderMine();
    } catch (e) { /* 静默 */ }
  }

  function renderMine() {
    const presets = PRESETS[state.lang];
    const el = $('myItemsList');
    if (!state.myItems.length) {
      el.innerHTML = `<div style="font-size:13px;color:var(--sub);padding:10px 0;">${esc(t('noMyItems'))}</div>`;
    } else {
      el.innerHTML = state.myItems.map(it => {
        const img = safeImg(it.photos && it.photos[0]);
        const reqs = it.requests || [];
        return `
          <div style="border:1px solid var(--border);border-radius:12px;padding:11px;margin-bottom:10px;">
            <div class="mine-row">
              ${img ? `<img class="mine-thumb" src="${esc(img)}" alt="" />` : '<div class="mine-thumb"></div>'}
              <div style="flex:1;min-width:0;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                  <strong style="font-size:14px;line-height:1.35;">${esc(it.title)}</strong>
                  ${it.status === 'approved' ? `<span class="badge badge-green">${esc(t('statusLive'))}</span>` : `<span class="badge badge-orange">${esc(t('statusPending'))}</span>`}
                </div>
                <div style="font-size:12.5px;color:var(--primary);font-weight:800;margin:5px 0;">
                  ${price(it.price)}
                  <span style="color:var(--sub);font-weight:500;"> · 📍 ${esc(locText(it))}</span>
                </div>
              </div>
            </div>
            ${reqs.length ? `<div style="font-size:11.5px;color:var(--sub);margin-top:6px;">${esc(t('reqCount', { n: reqs.length }))} · 👁 ${it.views || 0}${reqs.some(r => !r.seller_phone) ? ' · <span style="color:var(--orange);font-weight:700;">' + esc(t('pending')) + '</span>' : ''}</div>` : ''}
            <div style="text-align:right;margin-top:6px;">
              <button type="button" class="btn-ghost-danger" data-del="${esc(it.id)}">${esc(t('deleteItem'))}</button>
            </div>
          </div>`;
      }).join('');
    }

    const inc = [];
    state.myItems.forEach(it => (it.requests || []).forEach(r => inc.push(Object.assign({ item_title: it.title }, r))));
    inc.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    $('incomingList').innerHTML = !inc.length
      ? `<div style="font-size:13px;color:var(--sub);padding:10px 0;">${esc(t('noReqs'))}</div>`
      : inc.map(r => `
        <div style="background:var(--bg);padding:10px 11px;border-radius:12px;margin-bottom:8px;border:1px solid #ECEEF2;">
          <div style="font-size:11.5px;color:var(--sub);margin-bottom:4px;">${esc(t('forItem', { t: r.item_title }))}</div>
          <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;gap:6px;">
            <span>${esc(t('buyerAsks', { id: r.buyer_id }))}</span>
            ${r.seller_phone ? `<span style="color:var(--green);">${esc(t('responded'))}</span>` : `<span style="color:var(--orange);">${esc(t('pending'))}</span>`}
          </div>
          <div style="font-size:12.5px;margin:4px 0 6px;">«${esc(presets[r.preset])}»</div>
          ${r.seller_phone
            ? `<div style="font-size:12.5px;color:var(--green);font-weight:800;">${esc(t('youGave', { p: r.seller_phone }))}</div>`
            : `<button type="button" class="btn btn-primary btn-sm" data-reply="${esc(r.id)}">${esc(t('agreeBtn'))}</button>`}
        </div>`).join('');

    const sEl = $('mySentRequestsList');
    if (!state.sent.length) {
      sEl.innerHTML = `<div style="font-size:13px;color:var(--sub);padding:10px 0;">${esc(t('noSent'))}</div>`;
    } else {
      sEl.innerHTML = state.sent.map(r => `
        <div style="border:1px solid var(--border);border-radius:12px;padding:11px;margin-bottom:8px;">
          <div style="font-size:13.5px;font-weight:800;">${esc(r.title)} <span style="color:var(--primary);">${price(r.price)}</span></div>
          <div style="font-size:12px;color:var(--sub);margin:4px 0 6px;">${esc(t('mySentMsg', { m: presets[r.preset] }))}</div>
          ${r.seller_phone ? `
            <div style="background:var(--green-bg);padding:8px 10px;border-radius:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="font-size:13px;color:#14532D;font-weight:800;">${esc(t('sellerPhone', { p: r.seller_phone }))}</span>
              <span style="display:flex;gap:6px;">
                <a href="${esc(telHref(r.seller_phone))}" class="btn btn-green btn-sm" style="width:auto;text-decoration:none;">${esc(t('call'))}</a>
                <a href="${esc(waHref(r.seller_phone))}" target="_blank" rel="noopener" class="btn btn-outline btn-sm" style="text-decoration:none;">WhatsApp</a>
              </span>
            </div>` : `<span class="badge badge-orange">${esc(t('waitSeller'))}</span>`}
        </div>`).join('');
    }

    const unanswered = state.myItems.reduce((n, it) => n + (it.requests || []).filter(r => !r.seller_phone).length, 0);
    setBadge(unanswered);
  }

  function setBadge() {
    const n = state.chatUnread || 0;
    $('chatDot').textContent = n; $('chatDot').classList.toggle('hidden', !n);
    const b = $('reqBadge');
    b.textContent = n;
    b.classList.toggle('hidden', !n);
  }

  async function pollUnread() {
    if (!state.cred || document.hidden) return;
    try {
      const res = await rpc('unread_count', authParams());
      if (res.error) return;
      const known = state.myItems.reduce((n, it) => n + (it.requests || []).filter(r => !r.seller_phone).length, 0);
      if (res.count !== known) {
        if (state.tab === 'mine' || state.tab === 'msgs') await refreshMineData(); else setBadge(res.count);
      }
    } catch (e) {}
  }

  async function deleteItem(id) {
    if (!(await askConfirm(t('confirmDelete'), DLG[state.lang].ok, t('dlgCancel')))) return;
    try {
      const res = await rpc('delete_item', authParams({ p_item: id }));
      if (handleErr(res)) return;
      toast(t('deleted'));
      state.market = state.market.filter(x => x.id !== id);
      renderMarketGrid();
      refreshMineData();
    } catch (e) { toast(t('netError')); }
  }

  function openReply(reqId) {
    state.replyReqId = reqId;
    const last = lsGet('reloop_last_phone');
    $('sellerPhoneInput').value = last || '+7 ';
    showModal('replyPhoneModal');
  }

  async function confirmReply() {
    const phone = $('sellerPhoneInput').value.trim();
    if (!PHONE_OK.test(phone)) return toast(t('badPhone'));
    const btn = $('replyConfirmBtn');
    btn.disabled = true;
    try {
      const res = await rpc('respond_request', authParams({ p_req: state.replyReqId, p_phone: phone }));
      if (handleErr(res)) return;
      lsSet('reloop_last_phone', phone);
      state.tickets = res.tickets;
      renderAccount();
      hideModal('replyPhoneModal');
      toast(t('replyOk'));
      refreshMineData();
    } catch (e) {
      toast(t('netError'));
    } finally {
      btn.disabled = false;
    }
  }

  // ---------------- 事件 ----------------
  function bind() {
    $('langSeg').addEventListener('click', e => {
      const b = e.target.closest('[data-lang]');
      if (!b || b.dataset.lang === state.lang) return;
      state.lang = b.dataset.lang;
      lsSet(LS.LANG, state.lang);
      applyLang();
    });

    document.querySelectorAll('.tab-item').forEach(el => el.addEventListener('click', () => switchTab(el.dataset.tab)));

    let searchTimer;
    $('searchInput').addEventListener('input', () => {
      clearTimeout(searchTimer);
      updateHomeVisibility();
      searchTimer = setTimeout(() => loadMarket(true), 350);
    });
    $('cityFilter').addEventListener('change', () => loadMarket(true));
    $('catGrid').addEventListener('click', e => {
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      state.category = state.category === b.dataset.cat ? '' : b.dataset.cat;
      renderCats();
      updateHomeVisibility();
      loadMarket(true);
    });
    $('hotRow').addEventListener('click', e => {
      const b = e.target.closest('[data-kw]');
      if (!b) return;
      $('searchInput').value = b.dataset.kw;
      updateHomeVisibility();
      loadMarket(true);
    });
    $('sortTabs').addEventListener('click', e => {
      const b = e.target.closest('[data-sort]');
      if (!b) return;
      state.sort = b.dataset.sort;
      document.querySelectorAll('#sortTabs button').forEach(x => x.classList.toggle('on', x === b));
      loadMarket(true);
    });
    $('homeSections').addEventListener('click', e => {
      const card = e.target.closest('[data-item]');
      if (card) openItemDetail(card.dataset.item);
    });
    $('bannerTrack').addEventListener('click', e => {
      const sl = e.target.closest('[data-bi]');
      const b = sl && $('bannerTrack')._bs && $('bannerTrack')._bs[Number(sl.dataset.bi)];
      if (!b) return;
      if (b.link_item) return openItemById(b.link_item);
      if (b.link_cat) { state.category = b.link_cat; renderCats(); updateHomeVisibility(); loadMarket(true); window.scrollTo({ top: 0 }); }
    });
    $('loadMoreBtn').addEventListener('click', () => loadMarket(false));

    $('marketGrid').addEventListener('click', e => {
      const card = e.target.closest('[data-item]');
      if (card) openItemDetail(card.dataset.item);
    });

    $('pubCity').addEventListener('change', e => {
      $('pubCustomCity').classList.toggle('hidden', e.target.value !== 'other');
    });
    $('photoInput').addEventListener('change', handlePhotos);
    $('photoGrid').addEventListener('click', e => {
      const rm = e.target.closest('[data-remove]');
      if (rm) {
        const p = state.draft.splice(Number(rm.dataset.remove), 1)[0];
        if (p) URL.revokeObjectURL(p.url);
        return renderPhotoSlots();
      }
      if (e.target.closest('[data-act="addPhoto"]')) $('photoInput').click();
    });
    $('publishBtn').addEventListener('click', submitItem);

    $('view-msgs').addEventListener('click', e => {
      const r = e.target.closest('[data-reply]');
      if (r) openReply(r.dataset.reply);
    });
    $('view-mine').addEventListener('click', e => {
      const r = e.target.closest('[data-reply]');
      if (r) return openReply(r.dataset.reply);
      const d = e.target.closest('[data-del]');
      if (d) return deleteItem(d.dataset.del);
    });
    $('replyConfirmBtn').addEventListener('click', confirmReply);

    $('detailBack').addEventListener('click', () => closeDetail());
    $('detailFav').addEventListener('click', toggleFav);
    $('detailShare').addEventListener('click', shareItem);
    $('favGrid').addEventListener('click', e => {
      const card = e.target.closest('[data-item]');
      if (card) openItemDetail(card.dataset.item);
    });
    window.addEventListener('popstate', () => {
      if ($('chatPage').classList.contains('show')) return closeChat(true);
      if ($('sellerPage').classList.contains('show')) closeSeller(true);
      else closeDetail(true);
    });
    $('sellerBack').addEventListener('click', () => closeSeller());
    $('sellerPage').addEventListener('click', e => {
      const f = e.target.closest('[data-act="follow"]');
      if (f) return toggleFollow(f.dataset.seller, f);
      const card = e.target.closest('[data-item]');
      if (card) {
        $('sellerPage').classList.remove('show');
        state.sellerPushed = false;
        try { history.replaceState({ detail: card.dataset.item }, ''); } catch (e2) {}
        openItemDetail(card.dataset.item, true);
        $('itemModalBody').scrollTop = 0;
      }
    });
    $('followList').addEventListener('click', e => {
      const r = e.target.closest('[data-seller]');
      if (r) openSeller(r.dataset.seller);
    });
    $('itemModal').addEventListener('click', e => {
      const vc = e.target.closest('[data-vc]');
      if (vc) { if (!vc.classList.contains('disabled')) { state.sel.c = state.sel.c === vc.dataset.vc ? '' : vc.dataset.vc; refreshVariantUI(); } return; }
      const vs = e.target.closest('[data-vs]');
      if (vs) { if (!vs.classList.contains('disabled')) { state.sel.s = state.sel.s === vs.dataset.vs ? '' : vs.dataset.vs; refreshVariantUI(); } return; }
      if (e.target.closest('[data-act="sizechart"]')) { const im = safeImg(state.selItem && state.selItem.size_img); if (im) openViewer([im], 0); return; }
      const sp = e.target.closest('[data-spec]');
      if (sp) {
        const gi = sp.dataset.spec;
        state.specSel[gi] = Number(sp.dataset.val);
        document.querySelectorAll('#dSpecs [data-spec="' + gi + '"]').forEach(c => c.classList.toggle('selected', c === sp));
        return;
      }
      if (e.target.closest('[data-act="barfav"]')) return toggleFav();
      if (e.target.closest('[data-act="cs"]')) return openChat(state.selItem);
      const od = e.target.closest('[data-act="order"]');
      if (od) return openOrder(od.dataset.id);
      const chip = e.target.closest('[data-preset]');
      if (chip) {
        document.querySelectorAll('#itemModalBody .preset-chip').forEach(c => c.classList.remove('selected'));
        chip.classList.add('selected');
        state.selectedPreset = Number(chip.dataset.preset);
        return;
      }
      const act = e.target.closest('[data-act]');
      if (act && act.dataset.act === 'sendReq') return sendRequest(act.dataset.id, act);
      if (act && act.dataset.act === 'goMine') { closeDetail(); return switchTab('msgs'); }
      if (act && act.dataset.act === 'report') return reportItem(act.dataset.id);
      if (act && act.dataset.act === 'seller') return openSeller(act.dataset.id);
      if (act && act.dataset.act === 'follow') return toggleFollow(act.dataset.seller, act);
      const sim = e.target.closest('#dSimilar [data-item]');
      if (sim) { openItemDetail(sim.dataset.item, true); $('itemModalBody').scrollTop = 0; return; }
      const cp = e.target.closest('[data-copy]');
      if (cp) copyText(cp.dataset.copy);
    });

    $('idPill').addEventListener('click', () => {
      $('logoutPanel').classList.add('hidden');
      $('logoutBtn').classList.remove('hidden');
      state.secretVisible = false;
      renderAccount();
      showModal('accountModal');
    });
    $('toggleSecretBtn').addEventListener('click', () => {
      state.secretVisible = !state.secretVisible;
      renderAccount();
    });
    $('copySecretBtn').addEventListener('click', () => {
      copyText('VELA ID: ' + state.cred.id + '\nCode: ' + state.cred.secret);
    });
    $('recoverBtn').addEventListener('click', recover);
    $('newIdBtn').addEventListener('click', switchNewId);
    $('installBtn').addEventListener('click', doInstall);
    $('logoutBtn').addEventListener('click', () => {
      $('logoutPanel').classList.remove('hidden');
      $('logoutBtn').classList.add('hidden');
      $('logoutPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    document.querySelectorAll('.modal-mask').forEach(m => {
      m.addEventListener('click', e => {
        if (e.target === m) hideModal(m.id);
        const c = e.target.closest('[data-close]');
        if (c) hideModal(c.dataset.close);
      });
    });

    document.addEventListener('visibilitychange', () => { if (!document.hidden) pollChatUnread(); });
    setInterval(pollChatUnread, 10000);
    bindShop();
  }


  // ================= 下单 + 客服聊天 =================
  const SYS_ST = ['new', 'paid', 'shipped', 'done', 'refund', 'cancel'];
  let actx = null;
  function unlockAudio() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
    } catch (e) {}
  }
  function ding() {
    try {
      unlockAudio(); if (!actx) return;
      [[880, 0], [1175, 0.13]].forEach(([f, d]) => {
        const o = actx.createOscillator(), g = actx.createGain(), t0 = actx.currentTime + d;
        o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
        o.start(t0); o.stop(t0 + 0.28);
      });
      if (navigator.vibrate) navigator.vibrate(80);
    } catch (e) {}
  }
  function syncClock(res) { if (res && res.now) state.clockOff = Date.parse(res.now) - Date.now(); }
  function leftMs(iso) { return Date.parse(iso) - (Date.now() + state.clockOff); }
  function fmtLeft(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  function stLabel(s) { return t('st_' + s); }
  function hhmm(iso) { const d = new Date(iso); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  function specLine(o) { return [o.color, o.size].filter(Boolean).join(' / '); }

  // ---- 下单 ----
  function openOrder(id) {
    const it = state.selItem;
    if (!it || it.id !== id) return;
    const vars = Array.isArray(it.variants) ? it.variants : [];
    let unit = it.price, c = '', s = '';
    if (vars.length) {
      const hasC = vars.some(v => v.c), hasS = vars.some(v => v.s);
      if (hasC && !state.sel.c) return toast(t('pickSpec', { n: t('colorLabel') }));
      if (hasS && !state.sel.s) return toast(t('pickSpec', { n: t('sizeLabel') }));
      const v = variantOf(it, state.sel.c, state.sel.s);
      if (!v || !(v.stock > 0)) return toast(t('soldOut'));
      unit = it.price + (Number(v.add) || 0); c = state.sel.c; s = state.sel.s;
    }
    const ph = safeImg((it.photos || [])[0]);
    state.order = { item: it, c, s, unit };
    $('orderSum').innerHTML = `${ph ? `<img src="${esc(ph)}" alt="" />` : ''}<div><b>${esc(it.title)}</b><span>${esc([c, s].filter(Boolean).join(' / '))}</span><em>${price(unit)}</em></div>`;
    let ct = {}; try { ct = JSON.parse(lsGet('vela_contact') || '{}'); } catch (e) {}
    $('oName').value = ct.name || ''; $('oPhone').value = ct.phone || '+7 '; $('oAddr').value = ct.addr || ''; $('oNote').value = '';
    $('oQty').value = '1'; updateOrderTotal();
    showModal('orderModal');
  }
  function updateOrderTotal() {
    if (state.order) $('oTotal').textContent = price(state.order.unit * Number($('oQty').value || 1));
  }
  async function submitOrder() {
    const o = state.order; if (!o) return;
    const name = $('oName').value.trim(), phone = $('oPhone').value.trim(), addr = $('oAddr').value.trim();
    if (name.length < 2 || !/^[+0-9 ()-]{7,20}$/.test(phone) || addr.length < 5) return toast(t('orderFillAll'));
    const btn = $('orderSubmit'); btn.disabled = true;
    try {
      const res = await rpc('create_order', authParams({
        p_item: o.item.id, p_color: o.c, p_size: o.s, p_qty: Number($('oQty').value || 1),
        p_name: name, p_phone: phone, p_address: addr, p_note: $('oNote').value.trim()
      }));
      if (res.error === 'NO_STOCK') { toast(t('noStock')); openItemDetail(o.item.id, true); return hideModal('orderModal'); }
      if (res.error === 'LIMIT') return toast(t('orderLimit'));
      if (res.error === 'NOT_FOUND') { hideModal('orderModal'); closeDetail(); return loadMarket(true); }
      if (res.error === 'BAD_INPUT') return toast(t('orderFillAll'));
      if (handleErr(res)) return;
      syncClock(res);
      lsSet('vela_contact', JSON.stringify({ name, phone, addr }));
      hideModal('orderModal');
      toast(t('orderOk'));
      closeDetail();
      switchTab('msgs');
      loadMarket(true);
    } catch (e) { toast(t('netError')); }
    finally { btn.disabled = false; }
  }

  // ---- 我的订单 ----
  async function loadOrders() {
    if (!state.cred) return;
    try {
      const res = await rpc('my_orders', authParams());
      if (res.error) return;
      syncClock(res);
      state.orders = res.orders || [];
      renderOrders();
    } catch (e) {}
  }
  function renderOrders() {
    const box = $('ordersBox');
    if (!state.orders.length) { box.innerHTML = `<p class="o-empty">${esc(t('noOrders'))}</p>`; return; }
    box.innerHTML = state.orders.map(o => {
      const ph = safeImg(o.photo), isNew = o.status === 'new';
      return `<div class="o-card" data-oc="${o.id}">
        ${ph ? `<img src="${esc(ph)}" alt="" />` : '<div class="o-ph">👗</div>'}
        <div class="o-info"><b>${esc(o.item_title)}</b>
          <span>${esc(specLine(o))} × ${o.qty}</span>
          <em>${price(o.unit_price * o.qty)}</em>
          ${isNew ? `<span class="o-cd">${esc(t('payWithin'))} <b data-exp="${esc(o.expires_at)}">--:--</b></span>` : ''}
        </div>
        <div class="o-side"><span class="o-st st-${o.status}">${esc(stLabel(o.status))}</span>
          ${isNew ? `<button type="button" class="o-cancel" data-ocancel="${o.id}">${esc(t('cancelOrder'))}</button>` : ''}</div>
      </div>`;
    }).join('');
    tickCountdown();
  }
  let cdRefresh = 0;
  function tickCountdown() {
    let expired = false;
    document.querySelectorAll('[data-exp]').forEach(el => {
      const ms = leftMs(el.dataset.exp);
      el.textContent = fmtLeft(ms);
      if (ms <= 0) expired = true;
    });
    if (expired && Date.now() - cdRefresh > 4000) {
      cdRefresh = Date.now();
      loadOrders();
      if ($('chatPage').classList.contains('show')) pollChat(true);
    }
  }
  async function cancelOrder(id) {
    if (!(await askConfirm(t('cancelConfirm'), DLG[state.lang].ok, t('dlgCancel')))) return;
    try {
      const res = await rpc('cancel_my_order', authParams({ p_order: id }));
      if (handleErr(res)) return;
      loadOrders();
    } catch (e) { toast(t('netError')); }
  }

  // ---- 聊天 ----
  function sysText(m) {
    const b = m.body || '';
    if (b === 'expired') return t('sysExpired');
    if (b === 'buyer_cancel') return t('sysCancel');
    if (b.indexOf('status:') === 0) return t('sysStatus', { s: stLabel(b.slice(7)) });
    return b;
  }
  function orderCardHtml(o) {
    const ph = safeImg(o.photo), isNew = o.status === 'new';
    return `<div class="c-order"><div class="c-order-top">${ph ? `<img src="${esc(ph)}" alt="" />` : ''}<div><b>${esc(o.item_title)}</b>
      <span>${esc(specLine(o))} × ${o.qty} · ${price(o.unit_price * o.qty)}</span>
      <span class="o-st st-${o.status}">${esc(stLabel(o.status))}</span></div></div>
      ${isNew ? `<div class="c-cd">${esc(t('payWithin'))} <b data-exp="${esc(o.expires_at)}">--:--</b></div>` : ''}
      <div class="c-addr">${esc(o.customer || '')} · ${esc(o.phone || '')}<br>${esc(o.address || '')}</div></div>`;
  }
  function msgHtml(m) {
    if (m.kind === 'sys') return `<div class="c-sys">${esc(sysText(m))}</div>`;
    if (m.kind === 'order' && m.order) return `<div class="c-row me">${orderCardHtml(m.order)}<i>${hhmm(m.created_at)}</i></div>`;
    const it = m.item, ph = it && safeImg(it.photo);
    return `<div class="c-row ${m.from_shop ? 'shop' : 'me'}">
      ${it ? `<div class="c-item" data-item="${esc(it.id)}">${ph ? `<img src="${esc(ph)}" alt="" />` : ''}<div><b>${esc(it.title)}</b><span>${price(it.price)}</span></div></div>` : ''}
      ${m.body ? `<div class="c-bub">${esc(m.body)}</div>` : ''}<i>${hhmm(m.created_at)}</i></div>`;
  }
  function renderChat(stick) {
    const box = $('chatBody');
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    box.innerHTML = state.chatMsgs.length ? state.chatMsgs.map(msgHtml).join('') : `<div class="c-sys">${esc(t('chatEmpty'))}</div>`;
    tickCountdown();
    if (stick || nearBottom) box.scrollTop = box.scrollHeight;
  }
  function renderCtx() {
    const c = state.chatCtx, box = $('chatCtx');
    box.classList.toggle('hidden', !c);
    if (!c) return;
    const ph = safeImg((c.photos || [])[0]);
    box.innerHTML = `${ph ? `<img src="${esc(ph)}" alt="" />` : ''}<div><small>${esc(t('consulting'))}</small><b>${esc(c.title)}</b></div><button type="button" id="chatCtxX">✕</button>`;
  }
  async function openChat(item) {
    if (!state.cred) return;
    state.chatCtx = item || null; renderCtx();
    $('chatSub').textContent = state.shop.hours ? '🕒 ' + state.shop.hours : '';
    $('chatPage').classList.add('show');
    try { history.pushState({ chat: 1 }, ''); state.chatPushed = true; } catch (e) {}
    state.chatMsgs = []; state.chatLast = 0; renderChat(true);
    unlockAudio();
    await pollChat(true);
    $('chatBody').scrollTop = $('chatBody').scrollHeight;
    clearInterval(state.chatTimer);
    state.chatTimer = setInterval(() => { if (!document.hidden) pollChat(); }, 3000);
  }
  function closeChat(viaBack) {
    if (!$('chatPage').classList.contains('show')) return;
    $('chatPage').classList.remove('show');
    clearInterval(state.chatTimer);
    if (!viaBack && state.chatPushed) { state.chatPushed = false; try { history.back(); } catch (e) {} }
    else state.chatPushed = false;
    state.chatUnread = 0; setBadge(); loadOrders();
  }
  let chatBusy = false;
  async function pollChat(first) {
    if (chatBusy || !state.cred) return;
    chatBusy = true;
    try {
      const res = await rpc('my_messages', authParams({ p_after: state.chatLast, p_mark: true }));
      if (res.error) return;
      syncClock(res);
      const fresh = res.msgs || [];
      if (fresh.length) {
        state.chatMsgs = state.chatMsgs.concat(fresh);
        state.chatLast = fresh[fresh.length - 1].id;
        renderChat(first || fresh.some(m => !m.from_shop));
        if (!first && fresh.some(m => m.from_shop)) ding();
      } else if (first) renderChat(true);
      // 状态变化后订单卡片需要刷新：重新取最近的订单消息
      if (!first && fresh.some(m => m.kind === 'sys')) refreshOrderCards();
    } catch (e) {} finally { chatBusy = false; }
  }
  async function refreshOrderCards() {
    try {
      const res = await rpc('my_messages', authParams({ p_after: 0, p_mark: false }));
      if (res.error) return;
      state.chatMsgs = res.msgs || [];
      renderChat(false);
    } catch (e) {}
  }
  async function sendChat() {
    const inp = $('chatInput'), body = inp.value.trim();
    if (!body) return;
    const btn = $('chatSend'); btn.disabled = true;
    try {
      const res = await rpc('send_message', authParams({ p_body: body, p_item: state.chatCtx ? state.chatCtx.id : null }));
      if (res.error === 'RATE') return toast(t('rateLimit'));
      if (handleErr(res)) return;
      inp.value = ''; inp.style.height = ''; state.chatCtx = null; renderCtx();
      await pollChat(true);
    } catch (e) { toast(t('netError')); }
    finally { btn.disabled = false; }
  }
  async function pollChatUnread() {
    if (!state.cred || document.hidden || $('chatPage').classList.contains('show')) return;
    try {
      const res = await rpc('chat_unread', authParams());
      if (res.error) return;
      if (res.count > state.chatUnread) {
        ding(); toast(t('newMsg'));
        if (state.tab === 'msgs') loadOrders();
      }
      state.chatUnread = res.count; setBadge();
    } catch (e) {}
  }
  function bindShop() {
    document.addEventListener('pointerdown', unlockAudio);
    setInterval(tickCountdown, 1000);
    $('oQty').addEventListener('change', updateOrderTotal);
    $('orderSubmit').addEventListener('click', submitOrder);
    (function () {
      let ct = {}; try { ct = JSON.parse(lsGet('vela_contact') || '{}'); } catch (e) {}
      $('cName').value = ct.name || ''; $('cPhone').value = ct.phone || ''; $('cAddr').value = ct.addr || '';
      $('cSave').addEventListener('click', () => {
        const name = $('cName').value.trim(), phone = $('cPhone').value.trim(), addr = $('cAddr').value.trim();
        if ((name && name.length < 2) || (phone && !/^[+0-9 ()-]{7,20}$/.test(phone)) || (addr && addr.length < 5)) return toast(t('orderFillAll'));
        lsSet('vela_contact', JSON.stringify({ name, phone, addr }));
        toast(t('contactSaved'));
      });
    })();
    $('openChatBtn').addEventListener('click', () => openChat(null));
    $('chatBack').addEventListener('click', () => closeChat());
    $('chatSend').addEventListener('click', sendChat);
    $('chatInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } });
    $('chatInput').addEventListener('input', e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(110, e.target.scrollHeight) + 'px'; });
    $('chatCtx').addEventListener('click', e => { if (e.target.id === 'chatCtxX') { state.chatCtx = null; renderCtx(); } });
    $('chatBody').addEventListener('click', e => {
      const it = e.target.closest('[data-item]');
      if (it) openItemDetail(it.dataset.item);
    });
    $('ordersBox').addEventListener('click', e => {
      const c = e.target.closest('[data-ocancel]');
      if (c) return cancelOrder(c.dataset.ocancel);
      if (e.target.closest('[data-oc]')) openChat(null);
    });
  }

  // ---------------- 启动 ----------------
  async function boot() {
    const saved = lsGet(LS.LANG);
    state.lang = I18N[saved] ? saved : 'kk';
    bind();
    applyLang();

    if (!(await checkGeo())) {
      $('appShell').classList.add('hidden');
      $('geoBlockedView').classList.remove('hidden');
      return;
    }

    try {
      await ensureAccount();
    } catch (e) {
      toast(t('netError'));
    }
    renderAccount();
    $('bootView').classList.add('hidden');
    $('view-market').classList.remove('hidden');
    await loadMarket(true);
    loadHome();
    await loadShop();
    refreshMineData();
    refreshFavs();
    rpc('tick').catch(() => {});
    pollChatUnread();
    openFromLink();
  }

  async function openFromLink() {
    let id = '';
    try { id = new URLSearchParams(location.search).get('item') || ''; } catch (e) {}
    if (/^[0-9a-f-]{36}$/i.test(id)) openItemById(id);
  }

  boot();
})();
