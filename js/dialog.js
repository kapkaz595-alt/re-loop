/* 站内确认弹窗：替代浏览器自带的 confirm() */
(function () {
  var css = '.dlg-mask{position:fixed;inset:0;z-index:300;background:rgba(15,23,42,.52);display:flex;align-items:center;justify-content:center;padding:24px}' +
    '.dlg-box{background:#fff;border-radius:18px;width:100%;max-width:320px;padding:22px 18px 14px;animation:dlgIn .16s ease-out;font-family:inherit}' +
    '@keyframes dlgIn{from{transform:scale(.92);opacity:0}to{transform:scale(1);opacity:1}}' +
    '.dlg-msg{font-size:15px;line-height:1.55;color:#1F2329;font-weight:600;text-align:center;margin-bottom:18px;word-break:break-word}' +
    '.dlg-row{display:flex;gap:10px}' +
    '.dlg-row button{flex:1;border:none;border-radius:12px;padding:12px 8px;font-size:14.5px;font-weight:800;font-family:inherit;cursor:pointer}' +
    '.dlg-no{background:#F0F1F4;color:#4B5563}' +
    '.dlg-yes{background:#FF5A36;color:#fff}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  window.askConfirm = function (msg, ok, cancel) {
    return new Promise(function (resolve) {
      var m = document.createElement('div'); m.className = 'dlg-mask';
      var b = document.createElement('div'); b.className = 'dlg-box';
      var p = document.createElement('div'); p.className = 'dlg-msg'; p.textContent = msg;
      var r = document.createElement('div'); r.className = 'dlg-row';
      var n = document.createElement('button'); n.type = 'button'; n.className = 'dlg-no'; n.textContent = cancel || '取消';
      var y = document.createElement('button'); y.type = 'button'; y.className = 'dlg-yes'; y.textContent = ok || '确定';
      r.appendChild(n); r.appendChild(y); b.appendChild(p); b.appendChild(r); m.appendChild(b);
      function done(v) { m.remove(); resolve(v); }
      n.onclick = function () { done(false); };
      y.onclick = function () { done(true); };
      m.addEventListener('click', function (e) { if (e.target === m) done(false); });
      document.body.appendChild(m);
    });
  };
})();
