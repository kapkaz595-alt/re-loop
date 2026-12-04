(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const C = window.RELOOP_CONFIG;
  if (!C || !/^https:\/\//.test(C.SUPABASE_URL || '')) {
    $('loginMsg').textContent = 'js/config.js 有错误（检查引号和逗号）';
    return;
  }
  if (!window.supabase) {
    $('loginMsg').textContent = 'Supabase 组件加载失败，请换网络或关闭广告拦截后刷新';
    return;
  }
  const sb = supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
  let status = 'approved';
  let itemMap = {};
  let editing = null;   // 正在编辑的商品 id；null=新建
  let formPhotos = [];  // 表单里的图片 URL

  const STATUS_TXT = { pending: '待审核', approved: '上架中', rejected: '已下架', deleted: '已删除', all: '全部' };

  async function worker(path, body) {
    const { data } = await sb.auth.getSession();
    const jwt = data.session && data.session.access_token;
    const r = await fetch(C.WORKER_URL + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt },
      body: JSON.stringify(body || {})
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'worker');
    return d;
  }

  async function deletePhotos(urls) {
    if (!urls || !urls.length) return 0;
    const d = await worker('/admin/delete-photos', { urls });
    return d.deleted;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(m) {
    const el = $('toast'); el.textContent = m; el.style.display = 'block';
    clearTimeout(toast._t); toast._t = setTimeout(() => { el.style.display = 'none'; }, 2400);
  }
  function city(code, custom) {
    if (code === 'other') return custom || '其他';
    const c = CITIES.find(x => x[0] === code);
    return c ? c[3] + ' ' + c[2] : code;
  }

  async function showAdmin() {
    const { data: ok, error } = await sb.rpc('is_admin');
    if (error || !ok) {
      $('loginMsg').textContent = error
        ? '检查管理员失败：' + error.message + '（schema.sql 是否运行成功？）'
        : '登录成功，但该账号不在 admins 表里，请在 SQL Editor 运行 insert into admins ...';
      await sb.auth.signOut();
      return showLogin();
    }
    $('loginView').classList.add('hidden');
    $('adminView').classList.remove('hidden');
    $('logoutBtn').classList.remove('hidden');
    load();
  }

  function showLogin() {
    $('loginView').classList.remove('hidden');
    $('adminView').classList.add('hidden');
    $('logoutBtn').classList.add('hidden');
  }

  const REASONS = ['诈骗', '违禁品', '虚假图片', '广告/留联系方式', '其他'];
  const PRESET_TXT = ['物品还在吗？', '请留电话', '想看实物', '想当面交易'];
  const fmt = d => d ? new Date(d).toLocaleString('zh-CN') : '-';

  async function loadStats() {
    const { data } = await sb.rpc('admin_stats');
    if (!data) return;
    const cells = [
      ['用户', data.users_total], ['今日新用户', data.users_today], ['上架商品', data.items_live],
      ['总浏览', data.views_total], ['今日新商品', data.items_today], ['收藏总数', data.favs_total || 0]
    ];
    $('stats').innerHTML = cells.map(c => `<div class="stat"><b>${c[1]}</b><span>${c[0]}</span></div>`).join('');
    $('c_reports').textContent = data.reports_open || 0;
    $('c_banned').textContent = data.banned || 0;
  }

  const CAT_TXT = { electronics: '数码', fashion: '服饰', sports: '运动', home: '家居', books: '图书', kids: '母婴', auto: '汽车', other: '其他' };
  function specsText(sp) { return (Array.isArray(sp) ? sp : []).map(g => g.n + ': ' + (g.v || []).join(', ')).join('\n'); }
  function itemHtml(it) {
    return `
      <div class="adm-item">
        <div style="display:flex;gap:10px;">
          ${it.photos && it.photos[0] ? `<img src="${esc(it.photos[0])}" data-zoom="${esc(it.photos[0])}" style="width:72px;height:72px;object-fit:cover;border-radius:8px;flex-shrink:0;" alt="" />` : ''}
          <div style="min-width:0;flex:1;">
            <div style="font-size:14px;font-weight:800;">${esc(it.title)}</div>
            <div style="font-size:13px;color:var(--primary);font-weight:800;margin-top:3px;">
              ${Number(it.price).toLocaleString('ru-RU')} ₸
              ${it.orig_price ? `<s style="color:var(--sub);font-weight:600;">${Number(it.orig_price).toLocaleString('ru-RU')}</s>` : ''}
              <span class="badge ${it.status === 'approved' ? 'badge-green' : 'badge-orange'}" style="margin-left:4px;">${STATUS_TXT[it.status]}</span>
              ${it.pinned ? '<span class="tag tag-blue">置顶</span>' : ''}
            </div>
            <div style="font-size:12px;color:var(--sub);margin-top:3px;">
              ${CAT_TXT[it.category] || ''} · 库存 ${it.stock == null ? '不显示' : it.stock} · 👁 ${it.views || 0} · ⭐ ${it.fav_count || 0}
              ${Array.isArray(it.specs) && it.specs.length ? ' · 规格 ' + it.specs.length + ' 组' : ''}
            </div>
          </div>
        </div>
        <div class="adm-actions" style="margin-top:8px;">
          <button class="btn btn-primary btn-sm" style="width:auto;" data-edit="${it.id}">编辑</button>
          <button class="btn btn-outline btn-sm" data-stock="${it.id}">改库存</button>
          ${it.status === 'approved'
            ? `<button class="btn btn-outline btn-sm" data-set="rejected" data-id="${it.id}">下架</button>
               <button class="btn btn-outline btn-sm" data-pin="${it.pinned ? 0 : 1}" data-id="${it.id}">${it.pinned ? '取消置顶' : '置顶'}</button>`
            : `<button class="btn btn-outline btn-sm" data-set="approved" data-id="${it.id}">上架</button>`}
          <button class="btn btn-danger btn-sm" data-del="${it.id}">删除</button>
        </div>
      </div>`;
  }

  async function load() {
    loadStats();
    $('formView').classList.toggle('hidden', status !== 'form');
    $('settingsView').classList.toggle('hidden', status !== 'settings');
    $('bannerView').classList.toggle('hidden', status !== 'banners');
    if (status === 'banners') { $('list').innerHTML = ''; $('itemTools').classList.add('hidden'); return loadBanners(); }
    if (status === 'form') { $('list').innerHTML = ''; $('itemTools').classList.add('hidden'); return; }
    if (status === 'settings') { $('list').innerHTML = ''; $('itemTools').classList.add('hidden'); return loadSettings(); }
    const isItems = true;
    $('itemTools').classList.toggle('hidden', !isItems);
    $('selAll').checked = false;
    $('list').innerHTML = '<div class="center-note"><div class="spinner"></div>加载中...</div>';

    if (status === 'reports') {
      const { data, error } = await sb.rpc('admin_reports');
      if (error) { $('list').innerHTML = '<div class="center-note">加载失败</div>'; return; }
      $('list').innerHTML = data.length ? data.map(r => `
        <div class="adm-item">
          <div style="display:flex;gap:10px;">
            ${r.photo ? `<img src="${esc(r.photo)}" data-zoom="${esc(r.photo)}" style="width:64px;height:64px;object-fit:cover;border-radius:8px;" alt="" />` : ''}
            <div style="min-width:0;flex:1;">
              <strong style="font-size:14px;">${esc(r.title)}</strong>
              <div style="font-size:12px;color:var(--sub);margin-top:3px;">${esc(r.owner_id)} · ${STATUS_TXT[r.status] || r.status} · ${r.n} 人举报 · ${fmt(r.last_at)}</div>
              <div style="font-size:12px;margin-top:3px;">${(r.reasons || []).map(x => `<span class="tag tag-red">${REASONS[x]}</span>`).join('')}</div>
            </div>
          </div>
          <div class="adm-actions" style="margin-top:8px;">
            <button class="btn btn-outline btn-sm" data-set="rejected" data-id="${r.item_id}" data-then-resolve="1">下架(隐形)</button>
            ${r.owner_banned ? '' : `<button class="btn btn-outline btn-sm" data-ban="${esc(r.owner_id)}">封禁卖家</button>`}
            <button class="btn btn-outline btn-sm" data-resolve="${r.item_id}">忽略举报</button>
            <button class="btn btn-danger btn-sm" data-del="${r.item_id}">彻底删除</button>
          </div>
        </div>`).join('') : '<div class="center-note">没有待处理的举报</div>';
      return;
    }
    if (status === 'banned') {
      const { data, error } = await sb.rpc('admin_banned');
      if (error) { $('list').innerHTML = '<div class="center-note">加载失败</div>'; return; }
      $('list').innerHTML = data.length ? data.map(u => `
        <div class="adm-item">
          <strong>${esc(u.id)}</strong> <span style="font-size:12px;color:var(--sub);">帖子 ${u.items} · ${fmt(u.banned_at)}</span>
          <div style="font-size:12.5px;margin:4px 0;">原因：${esc(u.banned_reason || '-')}</div>
          <button class="btn btn-outline btn-sm" data-unban="${esc(u.id)}">解除封禁</button>
        </div>`).join('') : '<div class="center-note">没有封禁用户</div>';
      return;
    }
    if (status === 'requests') {
      const { data, error } = await sb.rpc('admin_requests');
      if (error) { $('list').innerHTML = '<div class="center-note">加载失败</div>'; return; }
      $('list').innerHTML = data.length ? data.map(r => `
        <div class="adm-item" style="font-size:13px;line-height:1.6;">
          <strong>${esc(r.title)}</strong><br>
          买家 ${esc(r.buyer_id)} → 卖家 ${esc(r.seller_id)}<br>
          问：${esc(PRESET_TXT[r.preset] || r.preset)} · ${fmt(r.created_at)}<br>
          ${r.seller_phone ? `<b>📞 ${esc(r.seller_phone)}</b> · ${fmt(r.responded_at)}` : '<span style="color:var(--sub);">卖家未回复</span>'}
        </div>`).join('') : '<div class="center-note">还没有记录</div>';
      return;
    }

    const { data, error } = await sb.rpc('admin_list', { p_status: status, p_q: $('searchQ').value.trim() });
    if (error) { $('list').innerHTML = '<div class="center-note">加载失败</div>'; return; }
    ['pending', 'approved', 'rejected', 'deleted'].forEach(s => { $('c_' + s).textContent = (data.counts && data.counts[s]) || 0; });
    itemMap = {}; data.items.forEach(x => { itemMap[x.id] = x; });
    $('list').innerHTML = data.items.length ? data.items.map(itemHtml).join('') : '<div class="center-note">没有商品</div>';
  }

  function selected() { return Array.from(document.querySelectorAll('[data-sel]:checked')).map(x => x.dataset.sel); }

  async function setStatus(id, st, note) {
    const args = { p_item: id, p_status: st };
    if (note !== undefined) args.p_note = note;
    return sb.rpc('admin_set_status', args);
  }

  $('list').addEventListener('click', async e => {
    const z = e.target.closest('[data-zoom]');
    if (z) { $('zoomImg').src = z.dataset.zoom; $('zoom').classList.add('show'); return; }
    const s = e.target.closest('[data-set]');
    if (s) {
      let note;
      s.disabled = true;
      const { error } = await setStatus(s.dataset.id, s.dataset.set, note);
      if (error) { s.disabled = false; return toast('操作失败'); }
      if (s.dataset.thenResolve) await sb.rpc('admin_resolve_reports', { p_item: s.dataset.id });
      toast('已设为：' + STATUS_TXT[s.dataset.set]);
      return load();
    }
    const ed = e.target.closest('[data-edit]');
    if (ed) { const it = itemMap[ed.dataset.edit]; if (it) openForm(it); return; }
    const sk = e.target.closest('[data-stock]');
    if (sk) {
      const v = await askInput('库存数量（留空 = 不显示库存）', '例如 20', '保存');
      if (v === null) return;
      const n = v === '' ? null : parseInt(v, 10);
      if (n !== null && !(n >= 0)) return toast('请输入数字');
      const { error } = await sb.rpc('admin_set_stock', { p_item: sk.dataset.stock, p_stock: n });
      if (error) return toast('操作失败');
      toast('已更新库存');
      return load();
    }
    const pn = e.target.closest('[data-pin]');
    if (pn) {
      const { error } = await sb.rpc('admin_set_pin', { p_item: pn.dataset.id, p_pin: pn.dataset.pin === '1' });
      if (error) return toast('操作失败');
      toast(pn.dataset.pin === '1' ? '已置顶' : '已取消置顶');
      return load();
    }
    const bn = e.target.closest('[data-ban]');
    if (bn) {
      const reason = await askInput('封禁 ' + bn.dataset.ban + '？该用户所有帖子会被隐藏，同一设备不能再注册新 ID。填写原因：', '原因', '封禁');
      if (reason === null) return;
      const { error } = await sb.rpc('admin_ban', { p_user: bn.dataset.ban, p_reason: reason });
      if (error) return toast('封禁失败');
      toast('已封禁 ' + bn.dataset.ban);
      return load();
    }
    const ub = e.target.closest('[data-unban]');
    if (ub) {
      if (!(await askConfirm('解除封禁 ' + ub.dataset.unban + '？（帖子不会自动恢复）'))) return;
      const { error } = await sb.rpc('admin_unban', { p_user: ub.dataset.unban });
      if (error) return toast('操作失败');
      toast('已解除');
      return load();
    }
    const rs = e.target.closest('[data-resolve]');
    if (rs) {
      const { error } = await sb.rpc('admin_resolve_reports', { p_item: rs.dataset.resolve });
      if (error) return toast('操作失败');
      toast('已忽略举报');
      return load();
    }
    const d = e.target.closest('[data-del]');
    if (d) {
      if (!(await askConfirm('彻底删除？图片和买家请求也会一起删除'))) return;
      d.disabled = true;
      const { data, error } = await sb.rpc('admin_delete_item', { p_item: d.dataset.del });
      if (error) { d.disabled = false; return toast('删除失败'); }
      try {
        const n = await deletePhotos(data.photos);
        toast('已删除（图片 ' + n + ' 张）');
      } catch (err) {
        toast('帖子已删，图片删除失败，可用「清理孤立图片」');
      }
      load();
    }
  });

  $('selAll').addEventListener('change', e => {
    document.querySelectorAll('[data-sel]').forEach(x => { x.checked = e.target.checked; });
  });
  async function batch(st) {
    const ids = selected();
    if (!ids.length) return toast('先勾选帖子');
    let note;
    if (st === 'rejected') { note = await askInput('批量拒绝 ' + ids.length + ' 条，备注（可留空）：', '备注'); if (note === null) return; }
    else if (!(await askConfirm('批量通过 ' + ids.length + ' 条？'))) return;
    const { error } = await sb.rpc('admin_set_status_many', { p_items: ids, p_status: st, p_note: note === undefined ? null : note });
    if (error) return toast('操作失败');
    toast('已处理 ' + ids.length + ' 条');
    load();
  }
  $('batchOk').addEventListener('click', () => batch('approved'));
  $('batchNo').addEventListener('click', () => batch('rejected'));
  let qTimer;
  $('searchQ').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(load, 400); });

  $('purgeBtn').addEventListener('click', async () => {
    if (!(await askConfirm('清空所有“用户已删除”的帖子和图片？'))) return;
    const btn = $('purgeBtn'); btn.disabled = true;
    try {
      const { data, error } = await sb.rpc('admin_purge_deleted');
      if (error) throw error;
      const n = await deletePhotos(data.photos);
      toast('已清空 ' + data.count + ' 条，图片 ' + n + ' 张');
    } catch (err) {
      toast('清空失败');
    }
    btn.disabled = false;
    load();
  });

  $('cleanupBtn').addEventListener('click', async () => {
    if (!(await askConfirm('删除 24 小时前上传、但没被任何帖子使用的图片？'))) return;
    const btn = $('cleanupBtn'); btn.disabled = true; btn.textContent = '清理中...';
    try {
      const d = await worker('/admin/cleanup');
      toast('共 ' + d.total + ' 张，已清理 ' + d.deleted + ' 张');
    } catch (err) {
      toast('清理失败');
    }
    btn.disabled = false; btn.textContent = '清理孤立图片';
  });


  // ---------------- 发布 / 编辑商品 ----------------
  const CAT_LIST = [['electronics', '📱 数码'], ['fashion', '👗 服饰'], ['sports', '⚽ 运动'], ['home', '🏠 家居'], ['books', '📚 图书'], ['kids', '🧸 母婴'], ['auto', '🚗 汽车'], ['other', '📦 其他']];
  $('fCat').innerHTML = CAT_LIST.map(c => `<option value="${c[0]}">${c[1]}</option>`).join('');

  function renderFormPhotos() {
    $('fPhotos').innerHTML = formPhotos.map((u, i) => `
      <div style="position:relative;flex-shrink:0;">
        <img src="${esc(u)}" alt="" />
        <button type="button" data-rm="${i}" style="position:absolute;top:-6px;right:-6px;width:22px;height:22px;border-radius:50%;border:none;background:#333;color:#fff;font-size:12px;">✕</button>
        ${i === 0 ? '<span style="position:absolute;left:4px;bottom:4px;background:rgba(0,0,0,.6);color:#fff;font-size:10px;padding:1px 5px;border-radius:4px;">封面</span>' : ''}
      </div>`).join('');
    $('fAddPhoto').classList.toggle('hidden', formPhotos.length >= 8);
  }

  function openForm(it) {
    editing = it ? it.id : null;
    formPhotos = it ? (it.photos || []).slice() : [];
    $('formTitle').textContent = it ? '编辑商品' : '发布商品';
    $('fSave').textContent = it ? '保存修改' : '发布';
    $('fTitle').value = it ? it.title : '';
    $('fCat').value = it ? it.category : 'other';
    $('fPrice').value = it ? it.price : '';
    $('fOrig').value = it && it.orig_price ? it.orig_price : '';
    $('fStock').value = it && it.stock != null ? it.stock : '';
    $('fSpecs').value = it ? specsText(it.specs) : '';
    $('fDesc').value = it ? (it.descr || '') : '';
    renderFormPhotos();
    setTab('form');
    window.scrollTo(0, 0);
  }

  function parseSpecs(txt) {
    const out = [];
    txt.split('\n').forEach(line => {
      const m = line.match(/^\s*([^:：]+)[:：](.+)$/);
      if (!m) return;
      const v = m[2].split(/[,，、]/).map(x => x.trim()).filter(Boolean).slice(0, 20);
      if (m[1].trim() && v.length) out.push({ n: m[1].trim().slice(0, 20), v: v.map(x => x.slice(0, 30)) });
    });
    return out.slice(0, 5);
  }

  async function compress(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const toBlob = (type, q) => new Promise(r => c.toBlob(r, type, q));
    let b = await toBlob('image/webp', 0.82);
    if (!b || b.type !== 'image/webp') b = await toBlob('image/jpeg', 0.85);
    return b;
  }
  async function uploadPhoto(blob) {
    const { data } = await sb.auth.getSession();
    const jwt = data.session && data.session.access_token;
    const r = await fetch(C.WORKER_URL + '/admin/upload', {
      method: 'POST', headers: { 'Content-Type': blob.type, Authorization: 'Bearer ' + jwt }, body: blob
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.url) throw new Error(d.error || 'upload');
    return d.url;
  }

  $('fAddPhoto').addEventListener('click', () => $('fFile').click());
  $('fFile').addEventListener('change', async e => {
    const files = Array.from(e.target.files || []).slice(0, 8 - formPhotos.length);
    e.target.value = '';
    if (!files.length) return;
    $('fAddPhoto').disabled = true; $('fAddPhoto').textContent = '上传中...';
    let fail = 0;
    for (const f of files) {
      try { formPhotos.push(await uploadPhoto(await compress(f))); renderFormPhotos(); } catch (err) { fail++; }
    }
    $('fAddPhoto').disabled = false; $('fAddPhoto').textContent = '＋ 添加图片';
    if (fail) toast(fail + ' 张上传失败（Worker 是否已更新？）');
  });
  $('fPhotos').addEventListener('click', e => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { formPhotos.splice(Number(rm.dataset.rm), 1); renderFormPhotos(); }
  });
  $('fCancel').addEventListener('click', () => setTab('approved'));

  $('fSave').addEventListener('click', async () => {
    const price = parseInt($('fPrice').value, 10);
    const orig = $('fOrig').value.trim() === '' ? null : parseInt($('fOrig').value, 10);
    const stock = $('fStock').value.trim() === '' ? null : parseInt($('fStock').value, 10);
    if ($('fTitle').value.trim().length < 2) return toast('请填写商品名称');
    if (!(price > 0)) return toast('请填写现价');
    if (orig != null && !(orig > 0)) return toast('原价不对');
    if (stock != null && !(stock >= 0)) return toast('库存不对');
    const specs = parseSpecs($('fSpecs').value);
    const args = {
      p_title: $('fTitle').value.trim(), p_price: price, p_orig: orig, p_stock: stock,
      p_specs: specs.length ? specs : null, p_category: $('fCat').value, p_descr: $('fDesc').value.trim(), p_photos: formPhotos
    };
    const btn = $('fSave'); btn.disabled = true;
    const { data, error } = editing
      ? await sb.rpc('admin_update_item', Object.assign({ p_item: editing }, args))
      : await sb.rpc('admin_create_item', args);
    btn.disabled = false;
    if (error || !data || data.error) return toast('保存失败，请检查填写内容');
    if (data.removed && data.removed.length) { try { await deletePhotos(data.removed); } catch (e) {} }
    toast(editing ? '已保存' : '已发布');
    setTab('approved');
  });


  // ---------------- 首页横幅 ----------------
  let bEdit = null;   // 正在编辑的横幅
  let bImage = '';
  $('bCat').innerHTML = CAT_LIST.map(c => `<option value="${c[0]}">${c[1]}</option>`).join('');
  function showBImg() {
    $('bImgBox').innerHTML = bImage ? `<img src="${esc(bImage)}" style="width:100%;max-height:140px;object-fit:cover;border-radius:10px;margin-bottom:8px;" alt="" />` : '';
    $('bPick').textContent = bImage ? '更换图片' : '选择图片';
  }
  function resetBForm() {
    bEdit = null; bImage = ''; showBImg();
    $('bLink').value = ''; $('bSort').value = 0;
    $('bItemWrap').classList.add('hidden'); $('bCatWrap').classList.add('hidden');
    $('bSave').textContent = '添加横幅'; $('bCancel').classList.add('hidden');
  }
  $('bLink').addEventListener('change', () => {
    $('bItemWrap').classList.toggle('hidden', $('bLink').value !== 'item');
    $('bCatWrap').classList.toggle('hidden', $('bLink').value !== 'cat');
  });
  $('bPick').addEventListener('click', () => $('bFile').click());
  $('bFile').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0]; e.target.value = '';
    if (!f) return;
    $('bPick').disabled = true; $('bPick').textContent = '上传中...';
    try { bImage = await uploadPhoto(await compress(f)); } catch (err) { toast('上传失败（Worker 是否已更新？）'); }
    $('bPick').disabled = false; showBImg();
  });
  $('bCancel').addEventListener('click', resetBForm);

  async function loadBanners() {
    const [bs, items] = await Promise.all([sb.rpc('admin_banners'), sb.rpc('admin_list', { p_status: 'approved', p_q: '' })]);
    const list = (items.data && items.data.items) || [];
    $('bItem').innerHTML = list.map(x => `<option value="${x.id}">${esc(x.title)}</option>`).join('') || '<option value="">（还没有上架商品）</option>';
    const rows = bs.data || [];
    $('bList').innerHTML = rows.length ? rows.map(b => `
      <div class="adm-item">
        <img src="${esc(b.image)}" style="width:100%;max-height:120px;object-fit:cover;border-radius:8px;" alt="" />
        <div style="font-size:12.5px;color:var(--sub);margin:6px 0;">
          排序 ${b.sort} · ${b.active ? '显示中' : '已隐藏'} ·
          ${b.link_item ? '跳转商品：' + esc(b.item_title || '') : b.link_cat ? '跳转分类：' + esc((CAT_LIST.find(c => c[0] === b.link_cat) || [])[1] || b.link_cat) : '不跳转'}
        </div>
        <div class="adm-actions">
          <button class="btn btn-outline btn-sm" data-bedit='${esc(JSON.stringify(b))}'>编辑</button>
          <button class="btn btn-outline btn-sm" data-btoggle='${esc(JSON.stringify(b))}'>${b.active ? '隐藏' : '显示'}</button>
          <button class="btn btn-danger btn-sm" data-bdel="${b.id}">删除</button>
        </div>
      </div>`).join('') : '<div class="center-note">还没有横幅</div>';
  }

  $('bList').addEventListener('click', async e => {
    const ed = e.target.closest('[data-bedit]');
    if (ed) {
      const b = JSON.parse(ed.dataset.bedit);
      bEdit = b; bImage = b.image; showBImg();
      $('bLink').value = b.link_item ? 'item' : b.link_cat ? 'cat' : '';
      $('bLink').dispatchEvent(new Event('change'));
      if (b.link_item) $('bItem').value = b.link_item;
      if (b.link_cat) $('bCat').value = b.link_cat;
      $('bSort').value = b.sort;
      $('bSave').textContent = '保存修改'; $('bCancel').classList.remove('hidden');
      window.scrollTo(0, 0); return;
    }
    const tg = e.target.closest('[data-btoggle]');
    if (tg) {
      const b = JSON.parse(tg.dataset.btoggle);
      const { error } = await sb.rpc('admin_save_banner', { p_id: b.id, p_image: b.image, p_item: b.link_item, p_cat: b.link_cat, p_sort: b.sort, p_active: !b.active });
      if (error) return toast('操作失败');
      return loadBanners();
    }
    const dl = e.target.closest('[data-bdel]');
    if (dl) {
      if (!(await askConfirm('删除这个横幅？'))) return;
      const { data, error } = await sb.rpc('admin_delete_banner', { p_id: dl.dataset.bdel });
      if (error) return toast('删除失败');
      if (data && data.image) { try { await deletePhotos([data.image]); } catch (err) {} }
      toast('已删除'); loadBanners();
    }
  });

  $('bSave').addEventListener('click', async () => {
    if (!bImage) return toast('请先选择图片');
    const kind = $('bLink').value;
    const args = {
      p_id: bEdit ? bEdit.id : null, p_image: bImage,
      p_item: kind === 'item' ? ($('bItem').value || null) : null,
      p_cat: kind === 'cat' ? $('bCat').value : null,
      p_sort: parseInt($('bSort').value, 10) || 0, p_active: bEdit ? bEdit.active : true
    };
    $('bSave').disabled = true;
    const { data, error } = await sb.rpc('admin_save_banner', args);
    $('bSave').disabled = false;
    if (error || !data || data.error) return toast('保存失败');
    if (data.removed) { try { await deletePhotos([data.removed]); } catch (err) {} }
    toast(bEdit ? '已保存' : '已添加');
    resetBForm(); loadBanners();
  });

  // ---------------- 店铺设置 ----------------
  async function loadSettings() {
    const { data } = await sb.rpc('shop_info');
    if (!data) return;
    $('setName').value = data.name || '';
    $('setWa').value = data.whatsapp ? '+' + data.whatsapp : '';
    $('setHours').value = data.hours || '';
    $('setNotice').value = data.notice || '';
    $('setFaq').value = data.faq || '';
    $('setHot').value = data.hot || '';
  }
  $('saveSettingsBtn').addEventListener('click', async () => {
    const { error } = await sb.rpc('admin_set_config', { p_name: $('setName').value, p_whatsapp: $('setWa').value, p_hours: $('setHours').value, p_notice: $('setNotice').value, p_faq: $('setFaq').value, p_hot: $('setHot').value });
    toast(error ? '保存失败' : '已保存');
  });

  $('zoom').addEventListener('click', () => $('zoom').classList.remove('show'));

  function setTab(s) {
    status = s;
    document.querySelectorAll('#tabs [data-s]').forEach(x => x.classList.toggle('on', x.dataset.s === s));
    load();
  }
  $('tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-s]');
    if (!b) return;
    if (b.dataset.s === 'form') openForm(null); else setTab(b.dataset.s);
  });
  $('refreshBtn').addEventListener('click', load);

  $('loginBtn').addEventListener('click', async () => {
    const btn = $('loginBtn');
    $('loginMsg').textContent = '';
    btn.disabled = true; btn.textContent = '登录中...';
    try {
      const { error } = await sb.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
      if (error) {
        const m = error.message || '';
        $('loginMsg').textContent = /confirm/i.test(m)
          ? '邮箱未确认：到 Supabase → Authentication → Users，删掉这个用户重新建，勾选 Auto Confirm User'
          : /invalid/i.test(m) ? '邮箱或密码错误' : '登录失败：' + m;
        return;
      }
      await showAdmin();
    } catch (err) {
      $('loginMsg').textContent = '网络错误：' + (err.message || err);
    } finally {
      btn.disabled = false; btn.textContent = '登录';
    }
  });

  $('logoutBtn').addEventListener('click', async () => { await sb.auth.signOut(); showLogin(); });

  setInterval(() => { if (!document.hidden && status === 'approved' && !$('adminView').classList.contains('hidden')) load(); }, 60000);

  sb.auth.getSession().then(({ data }) => { if (data.session) showAdmin(); });
})();
