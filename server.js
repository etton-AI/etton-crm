/*
 * server.js — ETTON CRM 公网版服务（静态站 + 每人独立账号登录 + 水印）
 *
 * 替代原 nginx 直接托管：登录校验通过后才下发页面与 seed 数据，
 * 未登录直接 curl seed 会拿到 401，实现「防外人看到数据」。
 * 登录用户通过 /api/me.js 注入 window.CRM_USER，前端叠加水印防截图外传。
 *
 * 依赖：Node 内置模块 + 同目录 auth.js（无 npm 依赖）。
 * 用户与签名密钥通过环境变量注入（Sealos Secret），不留在公开仓库：
 *   CRM_USERS            {"用户名":{"salt":"...","hash":"..."}}
 *   CRM_SESSION_SECRET   会话签名密钥
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const auth = require('./auth');

const SITE = path.join(__dirname, 'site');
const PORT = parseInt(process.env.PORT || '80', 10);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(Buffer.alloc(0)));
  });
}

function serveStatic(req, res) {
  let urlPath = req.url.split('?')[0];
  if (urlPath === '/') urlPath = '/monthly-public.html';
  let filePath;
  try {
    filePath = decodeURIComponent(urlPath);
  } catch (e) {
    res.writeHead(400); res.end('Bad Request'); return;
  }
  const abs = path.normalize(path.join(SITE, filePath));
  if (!abs.startsWith(SITE + path.sep) && abs !== SITE) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(abs, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found'); return;
    }
    const ext = path.extname(abs).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(abs).pipe(res);
  });
}

function currentUser(req) {
  const cookies = auth.parseCookies(req.headers.cookie);
  return auth.getSessionUser(cookies[auth.COOKIE_NAME]);
}

function handleLogin(req, res) {
  readBody(req).then((buf) => {
    const body = new URLSearchParams(buf.toString('utf8'));
    const username = (body.get('username') || '').trim();
    const password = body.get('password') || '';
    const next = auth.sanitizeNext(body.get('next'));
    if (username && auth.verify(username, password)) {
      res.writeHead(302, {
        'Set-Cookie': auth.cookieHeader(auth.createSession(username), auth.SESSION_TTL),
        'Location': next,
      });
      res.end();
    } else {
      sendHtml(res, 401, auth.loginPageHtml('账号或密码错误', next));
    }
  }).catch(() => sendHtml(res, 400, auth.loginPageHtml('请求解析失败', '/')));
}

function readForm(req) {
  return readBody(req).then((buf) => new URLSearchParams(buf.toString('utf8')));
}

function handleChangePassword(req, res, user) {
  readForm(req).then((body) => {
    const r = auth.changePassword(user, body.get('currentPassword') || '', body.get('newPassword') || '');
    sendJson(res, r.ok ? 200 : 400, r);
  }).catch(() => sendJson(res, 400, { ok: false, error: '请求解析失败' }));
}

function requireAdmin(res, user) {
  if (auth.isAdmin(user)) return true;
  sendJson(res, 403, { ok: false, error: '仅管理员可操作' });
  return false;
}

function handleListUsers(res, user) {
  if (!requireAdmin(res, user)) return;
  sendJson(res, 200, { ok: true, users: auth.listUsers() });
}

function handleAddUser(req, res, user) {
  if (!requireAdmin(res, user)) return;
  readForm(req).then((body) => {
    const r = auth.addUser(body.get('username'), body.get('password'), !!body.get('admin'));
    sendJson(res, r.ok ? 200 : 400, r);
  }).catch(() => sendJson(res, 400, { ok: false, error: '请求解析失败' }));
}

function handleRemoveUser(req, res, user) {
  if (!requireAdmin(res, user)) return;
  readForm(req).then((body) => {
    const r = auth.removeUser(body.get('username'));
    sendJson(res, r.ok ? 200 : 400, r);
  }).catch(() => sendJson(res, 400, { ok: false, error: '请求解析失败' }));
}

const server = http.createServer((req, res) => {
  const qIdx = req.url.indexOf('?');
  const urlPath = qIdx >= 0 ? req.url.slice(0, qIdx) : req.url;
  const query = qIdx >= 0 ? req.url.slice(qIdx) : '';

  // 登录 / 登出（无需认证）
  if (req.method === 'GET' && urlPath === auth.LOGIN_PATH) {
    const next = new URLSearchParams(query).get('next') || '/';
    return sendHtml(res, 200, auth.loginPageHtml('', next));
  }
  if (req.method === 'POST' && urlPath === auth.LOGIN_PATH) return handleLogin(req, res);
  if (req.method === 'POST' && urlPath === '/logout') {
    res.writeHead(302, { 'Set-Cookie': auth.cookieHeader('', 0), 'Location': auth.LOGIN_PATH });
    return res.end();
  }

  // 认证检查
  const user = currentUser(req);
  if (!user) {
    if (urlPath.startsWith('/api/')) return sendJson(res, 401, { ok: false, error: '未登录' });
    const next = req.url || '/';
    res.writeHead(302, { 'Location': auth.LOGIN_PATH + '?next=' + encodeURIComponent(next) });
    return res.end();
  }

  // 已登录
  if (req.method === 'GET' && urlPath === '/api/me.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    return res.end(auth.meJs(user, auth.isAdmin(user)));
  }
  if (req.method === 'GET' && urlPath === '/api/me') {
    return sendJson(res, 200, { user, admin: auth.isAdmin(user) });
  }
  if (req.method === 'POST' && urlPath === '/api/change-password') {
    return handleChangePassword(req, res, user);
  }
  if (req.method === 'GET' && urlPath === '/api/users') {
    return handleListUsers(res, user);
  }
  if (req.method === 'POST' && urlPath === '/api/users') {
    return handleAddUser(req, res, user);
  }
  if (req.method === 'POST' && urlPath === '/api/users/remove') {
    return handleRemoveUser(req, res, user);
  }
  // 根路径 302 → 公网版首页（保证浏览器 URL 落在 /monthly-public.html，M.isPublic() 按文件名识别）
  if (req.method === 'GET' && urlPath === '/') {
    res.writeHead(302, { 'Location': '/monthly-public.html' });
    return res.end();
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(req, res);
  }
  res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Method Not Allowed');
});

server.listen(PORT, () => {
  console.log(`ETTON CRM 公网版服务已启动：端口 ${PORT}`);
});
