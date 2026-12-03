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
  let status = 'pending';

  const STATUS_TXT = { pending: '待审核', approved: '已上架', rejected: '已拒绝', deleted: '用户已删除', all: '全部' };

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
      ['用户总数', data.users_total], ['今日新用户', data.users_today], ['今日新帖', data.items_today],
      ['已上架', data.items_live], ['待审核', data.items_pending], ['总浏览', data.views_total],
      ['今日留号请求', data.req_today], ['今日已回复', data.reply_today], ['待处理举报', data.reports_open]
    ];
    $('stats').innerHTML = cells.map(c => `<div class="stat"><b>${c[1]}</b><span>${c[0]}</span></div>`).join('');
    $('c_reports').textContent = data.reports_open || 0;
    $('c_banned').textContent = data.banned || 0;
  }

  function itemHtml(it) {
    return `
      <div class="adm-item">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
          <label style="font-size:14px;font-weight:800;display:flex;align-items:flex-start;">
            <input type="checkbox" class="adm-chk" data-sel="${it.id}" />${esc(it.title)}
          </label>
          <span class="badge ${it.status === 'approved' ? 'badge-green' : it.status === 'pending' ? 'badge-orange' : 'badge-blue'}">${STATUS_TXT[it.status]}</span>
        </div>
        <div style="font-size:13px;color:var(--primary);font-weight:800;margin-top:4px;">${Number(it.price).toLocaleString('ru-RU')} ₸
          ${it.pinned ? '<span class="tag tag-blue">置顶</span>' : ''}
          ${it.flagged ? '<span class="tag tag-red">疑似违规</span>' : ''}
          ${it.report_count > 0 ? `<span class="tag tag-red">被举报 ${it.report_count}</span>` : ''}
          ${it.owner_banned ? '<span class="tag tag-red">卖家已封禁</span>' : ''}
        </div>
        <div style="font-size:12px;color:var(--sub);margin-top:2px;">
          📍 ${esc(city(it.city, it.city_custom))}${it.spot ? ' · ' + esc(it.spot) : ''} · ${esc(it.owner_id)} ·
          ${fmt(it.created_at)} · 请求 ${it.req_count} · 👁 ${it.views || 0} · 粉丝 ${it.owner_followers || 0}
        </div>
        ${it.admin_note ? `<div style="font-size:12px;color:var(--orange);margin-top:4px;">备注：${esc(it.admin_note)}</div>` : ''}
        ${it.photos && it.photos.length ? `<div class="adm-photos">${it.photos.map(p => `<img src="${esc(p)}" data-zoom="${esc(p)}" loading="lazy" alt="" />`).join('')}</div>` : ''}
        ${it.descr ? `<p style="font-size:13px;background:var(--bg);padding:8px 10px;border-radius:8px;margin:6px 0;white-space:pre-wrap;">${esc(it.descr)}</p>` : ''}
        <div class="adm-actions">
          ${it.status !== 'approved' ? `<button class="btn btn-primary btn-sm" style="width:auto;" data-set="approved" data-id="${it.id}">通过</button>` : ''}
          ${it.status !== 'rejected' && it.status !== 'deleted' ? `<button class="btn btn-outline btn-sm" data-set="rejected" data-id="${it.id}">拒绝(隐形)</button>` : ''}
          ${it.status !== 'pending' && it.status !== 'deleted' ? `<button class="btn btn-outline btn-sm" data-set="pending" data-id="${it.id}">退回待审</button>` : ''}
          ${it.status === 'approved' ? `<button class="btn btn-outline btn-sm" data-pin="${it.pinned ? 0 : 1}" data-id="${it.id}">${it.pinned ? '取消置顶' : '置顶'}</button>` : ''}
          ${it.owner_banned ? '' : `<button class="btn btn-outline btn-sm" data-ban="${esc(it.owner_id)}">封禁卖家</button>`}
          ${it.report_count > 0 ? `<button class="btn btn-outline btn-sm" data-resolve="${it.id}">忽略举报</button>` : ''}
          <button class="btn btn-danger btn-sm" data-del="${it.id}">彻底删除</button>
        </div>
      </div>`;
  }

  async function load() {
    loadStats();
    const isItems = !['reports', 'banned', 'requests'].includes(status);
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
    $('list').innerHTML = data.items.length ? data.items.map(itemHtml).join('') : '<div class="center-note">没有内容</div>';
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
      if (s.dataset.set === 'rejected') {
        note = await askInput('拒绝备注（只有你自己能看到，可留空）', '例如：留了微信号 / 图片不清');
        if (note === null) return;
      }
      s.disabled = true;
      const { error } = await setStatus(s.dataset.id, s.dataset.set, note);
      if (error) { s.disabled = false; return toast('操作失败'); }
      if (s.dataset.thenResolve) await sb.rpc('admin_resolve_reports', { p_item: s.dataset.id });
      toast('已设为：' + STATUS_TXT[s.dataset.set]);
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

  $('zoom').addEventListener('click', () => $('zoom').classList.remove('show'));

  $('tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-s]');
    if (b) {
      status = b.dataset.s;
      document.querySelectorAll('#tabs [data-s]').forEach(x => x.classList.toggle('on', x === b));
      load();
    }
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

  setInterval(() => { if (!document.hidden && status === 'pending' && !$('adminView').classList.contains('hidden')) load(); }, 60000);

  sb.auth.getSession().then(({ data }) => { if (data.session) showAdmin(); });
})();
 
