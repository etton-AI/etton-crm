/*
 * auth.js — 登录校验 / 会话 cookie / 密码哈希 / 改密码（内网 crm-server.js 与公网 server.js 共用）
 *
 * 只用 Node 内置模块，无 npm 依赖。
 *
 * 用户存储优先级：
 *   1) CRM_USERS_FILE 指向的文件（存在时）—— 改密码写回这里，可持久化
 *   2) CRM_USERS 环境变量 —— 只读 bootstrap（公网首次启动，配合 PVC 文件持久化）
 *   3) 同目录 auth-users.json —— 内网默认
 *
 * 配置：
 *   CRM_USERS            JSON 字符串：{ "用户名": {"salt": "...", "hash": "..."} }
 *   CRM_USERS_FILE       用户表文件路径（公网设为 /data/auth-users.json，挂 PVC 持久化）
 *   CRM_SESSION_SECRET   会话签名密钥（公网务必用环境变量注入）
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SESSION_SECRET = process.env.CRM_SESSION_SECRET || 'etton-crm-local-session-secret';
const COOKIE_NAME = 'crm_auth';
const SESSION_TTL = 7 * 24 * 3600;      // 7 天（秒）
const LOGIN_PATH = '/login';
const MIN_PW_LEN = 6;

function usersFilePath() {
  return process.env.CRM_USERS_FILE || path.join(__dirname, 'auth-users.json');
}

function loadUsers() {
  const file = usersFilePath();
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) { /* fall through */ }
  if (process.env.CRM_USERS) {
    try { return JSON.parse(process.env.CRM_USERS); } catch (e) { /* fall through */ }
  }
  return {};
}

function saveUsers(users) {
  try {
    fs.writeFileSync(usersFilePath(), JSON.stringify(users, null, 2));
    return true;
  } catch (e) { return false; }
}

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(String(password), String(salt), 10000, 32, 'sha256').toString('hex');
}

function verifyWith(u, password) {
  if (!u || !u.salt || !u.hash) return false;
  try {
    const a = Buffer.from(u.hash, 'hex');
    const b = Buffer.from(hashPassword(password, u.salt), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (e) { return false; }
}

function verify(username, password) {
  return verifyWith(loadUsers()[username], password);
}

/** 修改密码：校验原密码后，用新盐重新哈希并写回用户文件。 */
function changePassword(username, oldPassword, newPassword) {
  if (!username) return { ok: false, msg: '未登录' };
  const newPw = String(newPassword || '');
  if (newPw.length < MIN_PW_LEN) return { ok: false, msg: '新密码至少 ' + MIN_PW_LEN + ' 位' };
  const users = loadUsers();
  const u = users[username];
  if (!u || !u.salt || !u.hash) return { ok: false, msg: '账号不存在' };
  if (!verifyWith(u, oldPassword)) return { ok: false, msg: '原密码错误' };
  const salt = crypto.randomBytes(16).toString('hex');
  users[username] = Object.assign({}, users[username], { salt, hash: hashPassword(newPw, salt) });
  if (!saveUsers(users)) return { ok: false, msg: '修改失败：无法写入用户文件' };
  return { ok: true };
}

/** 是否为管理员（管理员可见「账号管理」入口） */
function isAdmin(username) {
  return !!((loadUsers()[username] || {}).admin);
}

/** 列出用户（不含 salt/hash），供管理员管理 */
function listUsers() {
  const users = loadUsers();
  return Object.keys(users).map((u) => ({ username: u, admin: !!users[u].admin }))
    .sort((a, b) => a.username.localeCompare(b.username));
}

function addUser(username, password, admin) {
  const name = String(username || '').trim();
  if (!name) return { ok: false, msg: '账号不能为空' };
  if (String(password || '').length < MIN_PW_LEN) return { ok: false, msg: '密码至少 ' + MIN_PW_LEN + ' 位' };
  const users = loadUsers();
  if (users[name]) return { ok: false, msg: '账号已存在' };
  const salt = crypto.randomBytes(16).toString('hex');
  users[name] = { salt, hash: hashPassword(password, salt), admin: !!admin };
  if (!saveUsers(users)) return { ok: false, msg: '保存失败：无法写入用户文件' };
  return { ok: true };
}

function removeUser(username) {
  const name = String(username || '').trim();
  if (!name) return { ok: false, msg: '账号不能为空' };
  const users = loadUsers();
  if (!users[name]) return { ok: false, msg: '账号不存在' };
  if (users[name].admin) return { ok: false, msg: '不能删除管理员账号' };
  delete users[name];
  if (!saveUsers(users)) return { ok: false, msg: '保存失败：无法写入用户文件' };
  return { ok: true };
}

function b64url(s) { return Buffer.from(s).toString('base64url'); }
function sign(payload) { return crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url'); }

/** 生成会话 cookie 值：base64url(username).expiry.signature */
function createSession(username) {
  const expiry = Math.floor(Date.now() / 1000) + SESSION_TTL;
  const payload = b64url(username) + '.' + expiry;
  return payload + '.' + sign(payload);
}

/** 从 cookie 值解析出用户名，无效/过期返回 null */
function getSessionUser(cookieValue) {
  if (!cookieValue) return null;
  const parts = String(cookieValue).split('.');
  if (parts.length !== 3) return null;
  const [u, expiry, sig] = parts;
  if (sign(u + '.' + expiry) !== sig) return null;
  if (!/^\d+$/.test(expiry) || parseInt(expiry, 10) < Math.floor(Date.now() / 1000)) return null;
  try { return Buffer.from(u, 'base64url').toString('utf8'); } catch (e) { return null; }
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function cookieHeader(value, maxAge) {
  let h = COOKIE_NAME + '=' + value + '; Path=/; HttpOnly; SameSite=Lax';
  if (maxAge != null) h += '; Max-Age=' + maxAge;
  return h;
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** 校验 next 跳转目标，防止开放重定向 */
function sanitizeNext(next) {
  if (typeof next !== 'string' || !next) return '/';
  if (next.startsWith('/') && !next.startsWith('//')) return next;
  return '/';
}

/** 登录页（内嵌，避免额外静态文件；表单 POST 回 LOGIN_PATH） */
function loginPageHtml(error, next) {
  const n = sanitizeNext(next);
  const err = error ? '<div class="msg">' + escapeHtml(error) + '</div>' : '';
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>ETTON CRM · 登录</title><style>'
    + 'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#10212f;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}'
    + '.card{background:#fff;border-radius:12px;padding:32px 36px;width:340px;max-width:92vw;box-shadow:0 20px 60px rgba(0,0,0,.4)}'
    + 'h1{font-size:18px;margin:0 0 4px;color:#1f2937}h1 span{color:#0090D8}'
    + 'p{font-size:13px;color:#6b7280;margin:0 0 6px}'
    + 'label{display:block;font-size:12px;color:#6b7280;margin:14px 0 4px}'
    + 'input{width:100%;padding:9px 12px;border:1px solid #e5e9f0;border-radius:6px;font-size:14px;box-sizing:border-box}'
    + 'input:focus{outline:none;border-color:#0090D8}'
    + 'button{width:100%;margin-top:22px;padding:10px;background:#004890;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer}'
    + 'button:hover{background:#003a70}'
    + '.msg{font-size:12px;color:#dc2626;margin-top:12px}'
    + '</style></head><body><form class="card" method="POST" action="' + LOGIN_PATH + '">'
    + '<h1>ETTON<span>CRM</span></h1><p>请登录后访问（数据仅限内部）</p>'
    + '<input type="hidden" name="next" value="' + escapeHtml(n) + '">'
    + '<label>账号</label><input name="username" autocomplete="username" autofocus required>'
    + '<label>密码</label><input name="password" type="password" autocomplete="current-password" required>'
    + err
    + '<button type="submit">登录</button>'
    + '</form></body></html>';
}

/** 注入当前登录用户（前端水印读取 window.CRM_USER；管理员标记 window.CRM_ADMIN） */
function meJs(user, admin) {
  return 'window.CRM_USER = ' + JSON.stringify(user || '') + ';\n'
    + 'window.CRM_ADMIN = ' + (admin ? 'true' : 'false') + ';\n';
}

module.exports = {
  COOKIE_NAME, LOGIN_PATH, SESSION_TTL,
  loadUsers, saveUsers, hashPassword,
  verify, changePassword, isAdmin, listUsers, addUser, removeUser,
  createSession, getSessionUser, parseCookies,
  cookieHeader, loginPageHtml, sanitizeNext, meJs,
};
