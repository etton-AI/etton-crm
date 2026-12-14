/*
 * auth.js — 登录校验 / 会话 cookie / 密码哈希（内网 crm-server.js 与公网 server.js 共用）
 *
 * 只用 Node 内置模块，无 npm 依赖。
 *
 * 配置（环境变量优先）：
 *   CRM_USERS            JSON 字符串：{ "用户名": {"salt": "...", "hash": "..."} }
 *                        （公网用 Sealos Secret 注入，避免密码哈希进公开仓库）
 *   CRM_USERS_FILE       用户表文件路径（内网默认同目录 auth-users.json）
 *   CRM_SESSION_SECRET   会话签名密钥（公网务必用环境变量注入，不能留在公开代码里）
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const USERS_FILE = process.env.CRM_USERS_FILE || path.join(__dirname, 'auth-users.json');
const SESSION_SECRET = process.env.CRM_SESSION_SECRET || 'etton-crm-local-session-secret';
const COOKIE_NAME = 'crm_auth';
const SESSION_TTL = 7 * 24 * 3600;      // 7 天（秒）
const LOGIN_PATH = '/login';

function loadUsers() {
  if (process.env.CRM_USERS) {
    try { return JSON.parse(process.env.CRM_USERS); } catch (e) { /* fall through */ }
  }
  try { return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); } catch (e) { return {}; }
}

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(String(password), String(salt), 10000, 32, 'sha256').toString('hex');
}

function verify(username, password) {
  const u = loadUsers()[username];
  if (!u || !u.salt || !u.hash) return false;
  try {
    const a = Buffer.from(u.hash, 'hex');
    const b = Buffer.from(hashPassword(password, u.salt), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (e) { return false; }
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

/** 注入当前登录用户（前端水印读取 window.CRM_USER） */
function meJs(user) {
  return 'window.CRM_USER = ' + JSON.stringify(user || '') + ';\n';
}

module.exports = {
  COOKIE_NAME, LOGIN_PATH, SESSION_TTL,
  loadUsers, hashPassword, verify,
  createSession, getSessionUser, parseCookies,
  cookieHeader, loginPageHtml, sanitizeNext, meJs,
};
