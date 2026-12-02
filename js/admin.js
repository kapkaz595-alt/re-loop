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

  const STATUS_TXT = { pending: '待审核', approved: '已上架', rejected: '已拒绝', deleted: '用户已删除' };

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

  async function load() {
    $('list').innerHTML = '<div class="center-note"><div class="spinner"></div>加载中...</div>';
    const { data, error } = await sb.rpc('admin_list', { p_status: status });
    if (error) { $('list').innerHTML = '<div class="center-note">加载失败</div>'; return; }
    ['pending', 'approved', 'rejected', 'deleted'].forEach(s => { $('c_' + s).textContent = (data.counts && data.counts[s]) || 0; });
    if (!data.items.length) { $('list').innerHTML = '<div class="center-note">没有内容</div>'; return; }
    $('list').innerHTML = data.items.map(it => `
      <div class="adm-item">
        <div style="display:flex;justify-content:space-between;gap:8px;">
          <strong style="font-size:14px;">${esc(it.title)}</strong>
          <span class="badge ${it.status === 'approved' ? 'badge-green' : it.status === 'pending' ? 'badge-orange' : 'badge-blue'}">${STATUS_TXT[it.status]}</span>
        </div>
        <div style="font-size:13px;color:var(--primary);font-weight:800;margin-top:4px;">${Number(it.price).toLocaleString('ru-RU')} ₸</div>
        <div style="font-size:12px;color:var(--sub);margin-top:2px;">
          📍 ${esc(city(it.city, it.city_custom))}${it.spot ? ' · ' + esc(it.spot) : ''} · ${esc(it.owner_id)} ·
          ${new Date(it.created_at).toLocaleString('zh-CN')} · 请求 ${it.req_count}
        </div>
        ${it.photos && it.photos.length ? `<div class="adm-photos">${it.photos.map(p => `<img src="${esc(p)}" data-zoom="${esc(p)}" loading="lazy" alt="" />`).join('')}</div>` : ''}
        ${it.descr ? `<p style="font-size:13px;background:var(--bg);padding:8px 10px;border-radius:8px;margin:6px 0;white-space:pre-wrap;">${esc(it.descr)}</p>` : ''}
        <div class="adm-actions">
          ${it.status !== 'approved' ? `<button class="btn btn-primary btn-sm" style="width:auto;" data-set="approved" data-id="${it.id}">通过</button>` : ''}
          ${it.status !== 'rejected' && it.status !== 'deleted' ? `<button class="btn btn-outline btn-sm" data-set="rejected" data-id="${it.id}">拒绝(隐形)</button>` : ''}
          ${it.status !== 'pending' && it.status !== 'deleted' ? `<button class="btn btn-outline btn-sm" data-set="pending" data-id="${it.id}">退回待审</button>` : ''}
          <button class="btn btn-danger btn-sm" data-del="${it.id}">彻底删除</button>
        </div>
      </div>`).join('');
  }

  $('list').addEventListener('click', async e => {
    const z = e.target.closest('[data-zoom]');
    if (z) { $('zoomImg').src = z.dataset.zoom; $('zoom').classList.add('show'); return; }
    const s = e.target.closest('[data-set]');
    if (s) {
      s.disabled = true;
      const { error } = await sb.rpc('admin_set_status', { p_item: s.dataset.id, p_status: s.dataset.set });
      if (error) { s.disabled = false; return toast('操作失败'); }
      toast('已设为：' + STATUS_TXT[s.dataset.set]);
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
