/**
 * watermark.js — 页面水印：把「当前登录用户 + 时间戳」以半透明斜纹铺满整个页面。
 * 截图/录屏都会带上「谁在什么时间看的」，外发后可按用户名追责。
 *
 * 依赖：登录后由服务端 /api/me.js 注入 window.CRM_USER（见 auth.meJs）。
 */
(function () {
  'use strict';

  function init() {
    const user = window.CRM_USER || '';
    if (!user) return;

    const d = new Date();
    const p = (n) => (n < 10 ? '0' : '') + n;
    const stamp = user + '  ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
      + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());

    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 200;
    const ctx = canvas.getContext('2d');
    ctx.rotate(-0.35);
    ctx.font = '15px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(0,0,0,0.09)';
    ctx.fillText(stamp, 10, 40);
    ctx.fillText(stamp, 10, 110);
    ctx.fillText(stamp, 10, 180);
    ctx.fillText(stamp, 130, 40);
    ctx.fillText(stamp, 130, 110);

    const overlay = document.createElement('div');
    overlay.id = 'crm-watermark';
    overlay.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;pointer-events:none;'
      + 'z-index:2147483647;background:url(' + canvas.toDataURL('image/png') + ') repeat;';
    document.body.appendChild(overlay);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
