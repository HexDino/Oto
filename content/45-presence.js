(function () {
  'use strict';
  var ECO = window.__ECO;
  if (!ECO || ECO.presence) return;

  var IDLE_WARN = 60; // giây không tương tác thì bắt đầu cảnh báo
  var REPEAT_MS = 30000; // nhắc lại mỗi 30 giây khi đồng hồ đang tạm dừng
  var lastActivity = Date.now();
  var lastMark = 0;
  var popupSeen = false;
  var lastAlertAt = 0;
  var titleTimer = null;
  var originalTitle = null;

  function beep() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!beep.ctx) beep.ctx = new AC();
      var ctx = beep.ctx;
      if (ctx.state === 'suspended') ctx.resume();
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.value = 0.0001;
      osc.connect(gain);
      gain.connect(ctx.destination);
      var t = ctx.currentTime;
      gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      osc.start(t);
      osc.stop(t + 0.5);
    } catch (e) {
      /* autoplay policy may block it, notification is the fallback */
    }
  }

  function mark() {
    var now = Date.now();
    if (now - lastMark < 800) return;
    lastMark = now;
    lastActivity = now;
  }

  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove', 'scroll'].forEach(function (ev) {
    document.addEventListener(ev, mark, { passive: true, capture: true });
  });

  function flashTitle() {
    if (titleTimer) return;
    originalTitle = document.title;
    var on = false;
    titleTimer = setInterval(function () {
      on = !on;
      document.title = on ? '⏸ TẠM DỪNG GHI GIỜ — quay lại bấm tiếp tục' : originalTitle;
    }, 1200);
  }

  function restoreTitle() {
    if (!titleTimer) return;
    clearInterval(titleTimer);
    titleTimer = null;
    if (originalTitle) document.title = originalTitle;
    originalTitle = null;
  }

  function popupVisible() {
    var el = document.getElementById('inactivity-popup');
    if (!el) return false;
    var cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || 1) > 0;
  }

  // ngưỡng inactivity do server trả về, trang cache trong localStorage
  function idleLimit() {
    try {
      var n = parseInt(localStorage.getItem('alert_time_no_interaction'), 10);
      return isFinite(n) && n > 0 ? n : 0;
    } catch (e) {
      return 0;
    }
  }

  function tick() {
    if (!ECO.settings || !ECO.settings.enabled) return;

    var popup = popupVisible();
    var idle = (Date.now() - lastActivity) / 1000;

    if (popup && !popupSeen) {
      popupSeen = true;
      lastAlertAt = Date.now();
      if (ECO.hud) ECO.hud.note('Đồng hồ ĐANG TẠM DỪNG — bấm "tiếp tục" trên trang', 'warn');
      ECO.sendBg({ type: 'ECO_ALERT', kind: 'inactivity', on: true });
      flashTitle();
      beep();
      return;
    }

    // vẫn đang dừng: nhắc lại để không bị quên khi đang làm việc ở tab khác
    if (popup && popupSeen) {
      if (Date.now() - lastAlertAt >= REPEAT_MS) {
        lastAlertAt = Date.now();
        ECO.sendBg({ type: 'ECO_ALERT', kind: 'inactivity', on: true, repeat: true });
        beep();
      }
      return;
    }

    if (!popup && popupSeen) {
      popupSeen = false;
      lastActivity = Date.now();
      if (ECO.hud) ECO.hud.note('Đã tiếp tục ghi nhận giờ học', 'ok');
      ECO.sendBg({ type: 'ECO_ALERT', kind: 'inactivity', on: false });
      restoreTitle();
      return;
    }

    if (popup) return;

    var limit = idleLimit();
    if (limit > 0) {
      var left = Math.round(limit - idle);
      if (left <= Math.max(30, limit * 0.35)) {
        if (ECO.hud) {
          ECO.hud.note('Còn ~' + Math.max(0, left) + 's trước khi đồng hồ tạm dừng', 'warn');
        }
      }
      return;
    }

    if (idle >= IDLE_WARN) {
      var mins = Math.floor(idle / 60);
      var label = mins >= 1 ? mins + ' phút' : Math.round(idle) + ' giây';
      if (ECO.hud) ECO.hud.note('Không tương tác ' + label + ' — sắp bị tạm dừng ghi giờ', 'warn');
    }
  }

  setInterval(tick, 2000);

  /* ---------- auto-scroll while countdown is running ---------- */

  var SCROLL_MIN_MS = 5000;
  var SCROLL_MAX_MS = 10000;
  var scrollTimer = null;
  var scrollDir = 1;
  var lastUserScrollAt = 0;
  var programmaticUntil = 0;

  function randomMs(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
  }

  function countdownRunning() {
    var t = ECO.timer;
    if (!t || !t.running) return false;
    if (t.noCountdown) return false;
    if (t.endTime) return t.endTime * 1000 > Date.now();
    if (t.canvasRemaining != null) return t.canvasRemaining - (Date.now() - t.canvasAt) / 1000 > 0;
    if (t.remaining != null) return t.remaining > 0;
    return false;
  }

  function isWindowRoot(el) {
    return !el || el === document.documentElement || el === document.body || el === document.scrollingElement;
  }

  function isScrollable(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id === 'eco-hud' || (el.closest && el.closest('#eco-hud'))) return false;
    var extra = el.scrollHeight - el.clientHeight;
    if (extra < 48) return false;
    if (isWindowRoot(el)) return extra > 48;
    var oy = getComputedStyle(el).overflowY;
    return oy === 'auto' || oy === 'scroll' || oy === 'overlay';
  }

  function findScrollRoot() {
    var hinted = [
      '.o_wslides_lesson_content',
      '.o_wslides_fs_content',
      '.o_wslides_lesson_main',
      'main',
      '#wrapwrap'
    ];
    for (var i = 0; i < hinted.length; i++) {
      var el = document.querySelector(hinted[i]);
      if (isScrollable(el)) return el;
    }
    var se = document.scrollingElement || document.documentElement;
    if (se && se.scrollHeight > window.innerHeight + 48) return se;

    var nodes = document.querySelectorAll('div, main, section, article');
    var best = null;
    var bestArea = 0;
    for (var j = 0; j < nodes.length && j < 80; j++) {
      var n = nodes[j];
      if (!isScrollable(n)) continue;
      var r = n.getBoundingClientRect();
      if (r.height < 200) continue;
      var area = r.width * r.height;
      if (area > bestArea) {
        bestArea = area;
        best = n;
      }
    }
    return best;
  }

  function currentY(el) {
    return isWindowRoot(el) ? window.scrollY || document.documentElement.scrollTop || 0 : el.scrollTop;
  }

  function maxY(el) {
    if (isWindowRoot(el)) {
      var se = document.scrollingElement || document.documentElement;
      return Math.max(0, se.scrollHeight - window.innerHeight);
    }
    return Math.max(0, el.scrollHeight - el.clientHeight);
  }

  function applyScroll(el, dy) {
    programmaticUntil = Date.now() + 1200;
    try {
      if (isWindowRoot(el)) window.scrollBy({ top: dy, left: 0, behavior: 'smooth' });
      else if (typeof el.scrollBy === 'function') el.scrollBy({ top: dy, left: 0, behavior: 'smooth' });
      else el.scrollTop += dy;
    } catch (e) {
      try {
        if (isWindowRoot(el)) window.scrollTo(0, currentY(el) + dy);
        else el.scrollTop += dy;
      } catch (e2) {
        /* ignore */
      }
    }
  }

  function nudge() {
    if (!ECO.settings || !ECO.settings.enabled || ECO.settings.autoScroll === false) return;
    if (popupVisible()) return;
    if (!countdownRunning()) return;
    if (Date.now() - lastUserScrollAt < 4000) return;

    var el = findScrollRoot();
    if (!el) return;

    var y = currentY(el);
    var max = maxY(el);
    if (max < 48) return;

    var amount = 80 + Math.round(Math.random() * 140);
    if (scrollDir > 0 && y + 32 >= max) scrollDir = -1;
    else if (scrollDir < 0 && y <= 32) scrollDir = 1;

    applyScroll(el, scrollDir * amount);
    scrollDir *= -1;
    ECO.log('auto-scroll', scrollDir > 0 ? 'down-next' : 'up-next', amount);
  }

  function scheduleNudge() {
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = null;
    if (!ECO.settings || !ECO.settings.enabled || ECO.settings.autoScroll === false) return;
    scrollTimer = setTimeout(function () {
      try {
        nudge();
      } catch (e) {
        ECO.warn('auto-scroll', e);
      }
      scheduleNudge();
    }, randomMs(SCROLL_MIN_MS, SCROLL_MAX_MS));
  }

  function markUserScroll() {
    if (Date.now() < programmaticUntil) return;
    lastUserScrollAt = Date.now();
  }
  document.addEventListener('wheel', markUserScroll, { passive: true, capture: true });
  document.addEventListener('touchmove', markUserScroll, { passive: true, capture: true });
  document.addEventListener('scroll', markUserScroll, { passive: true, capture: true });

  if (ECO.onSettings) {
    ECO.onSettings(function () {
      scheduleNudge();
    });
  }
  scheduleNudge();

  ECO.presence = {
    idleSeconds: function () {
      return (Date.now() - lastActivity) / 1000;
    },
    popupVisible: popupVisible
  };
})();
