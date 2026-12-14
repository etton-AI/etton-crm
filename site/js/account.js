/**
 * account.js — 账号菜单：当前用户 + 修改密码 + 退出登录 + 账号管理（仅管理员可见）
 *
 * 依赖：登录后由 /api/me.js 注入 window.CRM_USER / window.CRM_ADMIN。
 * 后端接口：POST /api/change-password、GET /api/users、POST /api/users、POST /api/users/remove。
 */
(function () {
  'use strict';

  const USER = window.CRM_USER || '';
  const IS_ADMIN = !!window.CRM_ADMIN;
  if (!USER) return;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';

  async function post(url, obj) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(obj).toString(),
    });
    return res.json();
  }

  function closeModal() {
    const el = document.getElementById('crm-acct-modal');
    if (el) el.remove();
  }

  /* —— 修改密码 —— */
  function changePassword() {
    const cur = document.getElementById('acct-cur').value;
    const n1 = document.getElementById('acct-new').value;
    const n2 = document.getElementById('acct-new2').value;
    const msg = document.getElementById('acct-pw-msg');
    if (!cur) { msg.textContent = '请输入原密码'; msg.style.color = '#dc2626'; return; }
    if (n1.length < 6) { msg.textContent = '新密码至少 6 位'; msg.style.color = '#dc2626'; return; }
    if (n1 !== n2) { msg.textContent = '两次输入的新密码不一致'; msg.style.color = '#dc2626'; return; }
    post('/api/change-password', { currentPassword: cur, newPassword: n1 }).then((r) => {
      if (r.ok) {
        msg.textContent = '密码已修改，下次登录请用新密码';
        msg.style.color = '#16a34a';
        document.getElementById('acct-cur').value = '';
        document.getElementById('acct-new').value = '';
        document.getElementById('acct-new2').value = '';
      } else {
        msg.textContent = r.error || r.msg || '修改失败';
        msg.style.color = '#dc2626';
      }
    });
  }

  /* —— 账号管理（管理员）—— */
  function refreshUsers() {
    fetch('/api/users').then((r) => r.json()).then((d) => {
      const box = document.getElementById('acct-users');
      if (!box) return;
      const list = (d.users || []);
      box.innerHTML = list.map((u) =>
        '<div style="display:flex;align-items:center;justify-content:space-between;padding:6px 0;border-bottom:1px solid #eef2f6">'
        + '<span><b>' + esc(u.username) + '</b>' + (u.admin ? ' <span style="background:#e0f3fb;color:#0090D8;border-radius:4px;padding:0 5px;font-size:10px">管理</span>' : '') + '</span>'
        + (u.admin ? '' : '<button class="acct-del" data-u="' + esc(u.username) + '" style="background:#fff;color:#dc2626;border:1px solid #fecaca;border-radius:6px;padding:3px 10px;font-size:12px;cursor:pointer">删除</button>')
        + '</div>'
      ).join('');
      box.querySelectorAll('.acct-del').forEach((b) => {
        b.onclick = () => {
          if (!confirm('确认删除账号「' + b.dataset.u + '」？')) return;
          post('/api/users/remove', { username: b.dataset.u }).then((r) => {
            if (r.ok) refreshUsers();
            else alert(r.error || r.msg || '删除失败');
          });
        };
      });
    });
  }

  function addUser() {
    const name = document.getElementById('acct-add-name').value.trim();
    const pw = document.getElementById('acct-add-pw').value;
    const admin = document.getElementById('acct-add-admin').checked;
    if (!name) { alert('请输入账号'); return; }
    if (pw.length < 6) { alert('密码至少 6 位'); return; }
    post('/api/users', { username: name, password: pw, admin: admin ? '1' : '' }).then((r) => {
      if (r.ok) {
        document.getElementById('acct-add-name').value = '';
        document.getElementById('acct-add-pw').value = '';
        document.getElementById('acct-add-admin').checked = false;
        refreshUsers();
      } else {
        alert(r.error || r.msg || '添加失败');
      }
    });
  }

  /* —— 弹窗 —— */
  function openModal() {
    closeModal();
    const overlay = document.createElement('div');
    overlay.id = 'crm-acct-modal';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.5);z-index:9999999;display:flex;align-items:center;justify-content:center;font-family:' + FONT;

    let html = '<div style="background:#fff;border-radius:12px;width:460px;max-width:92vw;max-height:90vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.3)">'
      + '<div style="display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid #e5e9f0;font-weight:600">'
      + '<span>账号 · ' + esc(USER) + (IS_ADMIN ? ' <span style="background:#e0f3fb;color:#0090D8;border-radius:4px;padding:0 6px;font-size:11px">管理员</span>' : '') + '</span>'
      + '<button id="acct-close" style="border:none;background:none;font-size:22px;cursor:pointer;color:#6b7280;line-height:1">×</button></div>'
      + '<div style="padding:18px">';

    // 修改密码
    html += '<div style="font-size:13px;color:#6b7280;margin-bottom:8px">修改密码</div>'
      + '<input id="acct-cur" type="password" placeholder="原密码" style="width:100%;padding:8px 10px;border:1px solid #e5e9f0;border-radius:6px;font-size:13px;margin-bottom:8px;box-sizing:border-box">'
      + '<input id="acct-new" type="password" placeholder="新密码（至少 6 位）" style="width:100%;padding:8px 10px;border:1px solid #e5e9f0;border-radius:6px;font-size:13px;margin-bottom:8px;box-sizing:border-box">'
      + '<input id="acct-new2" type="password" placeholder="确认新密码" style="width:100%;padding:8px 10px;border:1px solid #e5e9f0;border-radius:6px;font-size:13px;margin-bottom:8px;box-sizing:border-box">'
      + '<div id="acct-pw-msg" style="font-size:12px;min-height:16px;margin-bottom:6px"></div>'
      + '<button onclick="CRM_account.changePw()" style="background:#004890;color:#fff;border:none;border-radius:6px;padding:8px 16px;font-size:13px;cursor:pointer">修改密码</button>';

    // 账号管理（仅管理员）
    if (IS_ADMIN) {
      html += '<div style="margin-top:20px;padding-top:16px;border-top:1px solid #e5e9f0">'
        + '<div style="font-size:13px;color:#6b7280;margin-bottom:8px">账号管理</div>'
        + '<div id="acct-users"></div>'
        + '<div style="display:flex;gap:6px;margin-top:10px;align-items:center">'
        + '<input id="acct-add-name" placeholder="新账号" style="flex:1;padding:7px 10px;border:1px solid #e5e9f0;border-radius:6px;font-size:13px">'
        + '<input id="acct-add-pw" type="text" placeholder="初始密码" style="flex:1;padding:7px 10px;border:1px solid #e5e9f0;border-radius:6px;font-size:13px">'
        + '<label style="font-size:12px;color:#6b7280;white-space:nowrap"><input id="acct-add-admin" type="checkbox"> 管理员</label>'
        + '<button onclick="CRM_account.addUser()" style="background:#0090D8;color:#fff;border:none;border-radius:6px;padding:7px 12px;font-size:13px;cursor:pointer">添加</button>'
        + '</div></div>';
    }

    // 退出登录
    html += '<div style="margin-top:20px;padding-top:16px;border-top:1px solid #e5e9f0;display:flex;justify-content:flex-end">'
      + '<button id="acct-logout" style="background:#fff;color:#dc2626;border:1px solid #fecaca;border-radius:6px;padding:7px 14px;font-size:13px;cursor:pointer">退出登录</button>'
      + '</div>';

    html += '</div></div>';
    overlay.innerHTML = html;
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
      else if (e.target.id === 'acct-close') closeModal();
    });
    document.getElementById('acct-logout').onclick = () => {
      const f = document.createElement('form');
      f.method = 'POST'; f.action = '/logout';
      document.body.appendChild(f); f.submit();
    };
    if (IS_ADMIN) refreshUsers();
  }

  // 暴露给 onclick
  window.CRM_account = { changePw: changePassword, addUser: addUser };

  // 右下角账号入口
  function init() {
    const pill = document.createElement('div');
    pill.id = 'crm-acct-pill';
    pill.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:999999;background:#10212f;color:#fff;'
      + 'padding:7px 14px;border-radius:999px;font-size:12px;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.25);'
      + 'font-family:' + FONT + ';display:flex;align-items:center;gap:8px;user-select:none';
    pill.innerHTML = '<span style="opacity:.7">账号</span><b>' + esc(USER) + '</b>'
      + (IS_ADMIN ? '<span style="background:#0090D8;border-radius:4px;padding:0 5px;font-size:10px">管理</span>' : '');
    pill.onclick = openModal;
    document.body.appendChild(pill);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
