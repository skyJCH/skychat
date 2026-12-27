/* Paper & Ink — 非侵入式界面增强脚本
 * 只负责排版装饰、日期行、目录式快捷提问和动效开关，不改动应用状态逻辑。
 */
(function () {
  'use strict';

  var MOTION_KEY = 'chat-demo-aurora-motion';
  var seenMessages = typeof WeakSet === 'function' ? new WeakSet() : null;

  var prompts = [
    {
      label: '把一个模糊的想法，聊成能执行的计划',
      prompt: '我最近有个模糊的想法，想请你先通过几个问题帮我理清思路，最后再一起整理成一份可执行的计划。'
    },
    {
      label: '用大白话讲明白一个复杂概念',
      prompt: '请用大白话和生活里的一个例子解释「注意力机制」，不要堆砌术语，讲完再帮我检查是不是真的听懂了。'
    },
    {
      label: '删掉一段文字里的套话和冗余',
      prompt: '我接下来发一段文字给你，请帮我删掉套话和废话，保留原本的意思和语气，但读起来更干净、更像人写的。'
    }
  ];

  function isMotionEnabled() {
    return !document.body.classList.contains('fx-motion-off');
  }

  function setMotion(enabled, persist) {
    document.body.classList.toggle('fx-motion-off', !enabled);
    document.querySelectorAll('.fx-motion-btn').forEach(function (btn) {
      btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      btn.textContent = enabled ? '动效 开' : '动效 关';
      btn.title = enabled ? '界面动效已开启，点击关闭' : '界面动效已关闭，点击开启';
    });
    if (persist) {
      try { localStorage.setItem(MOTION_KEY, enabled ? '1' : '0'); } catch (e) {}
    }
  }

  function mountPaperGrain() {
    if (!document.querySelector('.fx-aurora')) {
      var layer = document.createElement('div');
      layer.className = 'fx-aurora';
      layer.setAttribute('aria-hidden', 'true');
      document.body.insertBefore(layer, document.body.firstChild);
    }
  }

  function dateLine() {
    var now = new Date();
    var weeks = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    var h = now.getHours();
    var part = h < 5 ? '夜深了' : h < 9 ? '早上好' : h < 12 ? '上午好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
    return (now.getMonth() + 1) + '月' + now.getDate() + '日 ' + weeks[now.getDay()] + ' · ' + part;
  }

  function buildPromptIndex() {
    var box = document.createElement('div');
    box.className = 'fx-prompt-index';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', '试着这样开始');
    prompts.forEach(function (item, i) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fx-prompt-item';
      btn.dataset.prompt = item.prompt;
      var num = document.createElement('span');
      num.className = 'fx-prompt-num';
      num.textContent = '0' + (i + 1);
      var label = document.createElement('span');
      label.className = 'fx-prompt-label';
      label.textContent = item.label;
      var arrow = document.createElement('span');
      arrow.className = 'fx-prompt-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '→';
      btn.appendChild(num);
      btn.appendChild(label);
      btn.appendChild(arrow);
      box.appendChild(btn);
    });
    return box;
  }

  function fillComposer(text) {
    var welcome = document.querySelector('.welcome-_1f155');
    var textarea = (welcome && welcome.querySelector('textarea.textarea-ed6f47')) || document.querySelector('textarea.textarea-ed6f47');
    if (!textarea) return;
    textarea.focus({ preventScroll: true });
    var setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    if (setter && setter.set) setter.set.call(textarea, text);
    else textarea.value = text;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    var len = textarea.value.length;
    try { textarea.setSelectionRange(len, len); } catch (e) {}
  }

  function enhanceWelcome() {
    document.querySelectorAll('.welcome-_1f155').forEach(function (welcome) {
      var greeting = welcome.querySelector('.greeting-_1f155');
      if (greeting && !welcome.querySelector('.fx-hero-badge')) {
        var badge = document.createElement('div');
        badge.className = 'fx-hero-badge';
        var dot = document.createElement('span');
        dot.className = 'fx-badge-dot';
        var text = document.createElement('span');
        text.textContent = dateLine();
        badge.appendChild(dot);
        badge.appendChild(text);
        greeting.parentNode.insertBefore(badge, greeting);
      }
      if (greeting && !welcome.querySelector('.fx-welcome-subtitle')) {
        var sub = document.createElement('p');
        sub.className = 'fx-welcome-subtitle';
        sub.textContent = '想到什么就写什么，不用先想好措辞。';
        greeting.parentNode.insertBefore(sub, greeting.nextSibling);
      }
      var inputBox = welcome.querySelector('.wrapper-ed6f47');
      if (inputBox && !welcome.querySelector('.fx-prompt-index')) {
        inputBox.parentNode.insertBefore(buildPromptIndex(), inputBox.nextSibling);
      }
    });
  }

  function enhanceMessages() {
    document.querySelectorAll('.message-e1faee').forEach(function (msg) {
      if (seenMessages) {
        if (!seenMessages.has(msg)) {
          seenMessages.add(msg);
          msg.classList.add('fx-msg-enter');
        }
      } else if (!msg.classList.contains('fx-msg-enter')) {
        msg.classList.add('fx-msg-enter');
      }
    });
  }

  function mountMotionButton() {
    document.querySelectorAll('.bottom-ac14ac').forEach(function (bottom) {
      if (bottom.querySelector('.fx-motion-btn')) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fx-motion-btn';
      btn.setAttribute('aria-label', '切换界面动效');
      bottom.appendChild(btn);
    });
    setMotion(isMotionEnabled(), false);
  }

  function bindInteractions() {
    if (document.documentElement.dataset.auroraBound === '1') return;
    document.documentElement.dataset.auroraBound = '1';
    document.addEventListener('click', function (e) {
      var item = e.target && e.target.closest ? e.target.closest('.fx-prompt-item') : null;
      if (item && item.dataset.prompt) fillComposer(item.dataset.prompt);
    });
  }

  var scheduled = false;
  function scheduleEnhance() {
    if (scheduled) return;
    scheduled = true;
    (window.requestAnimationFrame || window.setTimeout)(function () {
      scheduled = false;
      runEnhance();
    });
  }

  // Kimi 风格思考模块：状态类、外部补齐标题栏（兼容无 thinking 标记的消息）、计时与自动收起
  var thinkMeta = typeof WeakMap === 'function' ? new WeakMap() : null;
  var thinkTickHandle = null;

  function getThinkMeta(area) {
    if (!thinkMeta) return { start: Date.now(), end: null };
    var m = thinkMeta.get(area);
    if (!m) {
      m = { start: Date.now(), end: null };
      thinkMeta.set(area, m);
    }
    return m;
  }

  function buildThinkHead() {
    var head = document.createElement('div');
    head.className = 'fx-think-head';
    head.setAttribute('role', 'button');
    head.setAttribute('tabindex', '0');
    head.innerHTML =
      '<span class="fx-think-icon" aria-hidden="true">' +
        '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>' +
      '</span>' +
      '<span class="fx-think-label"></span>' +
      '<span class="fx-think-time"></span>' +
      '<svg class="fx-think-caret" viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5.25L7 8.75L10.5 5.25"/></svg>';

    var areaRef = null;
    head.addEventListener('click', function () {
      if (!areaRef || !areaRef.isConnected) return;
      areaRef.classList.toggle('fx-user-collapsed');
      renderThinkHead(head, areaRef);
    });
    head.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        head.click();
      }
    });
    head._setArea = function (a) { areaRef = a; };
    return head;
  }

  function renderThinkHead(head, area) {
    var m = getThinkMeta(area);
    var active = area.classList.contains('fx-thinking');
    var collapsed = area.classList.contains('fx-user-collapsed');
    head.classList.toggle('fx-thinking', active);
    head.classList.toggle('fx-collapsed', collapsed);
    head.setAttribute('aria-expanded', collapsed ? 'false' : 'true');

    var label = head.querySelector('.fx-think-label');
    var pill = head.querySelector('.fx-think-time');
    if (active) {
      var now = Date.now();
      var sec = Math.max(0, Math.floor((now - m.start) / 1000));
      if (label.textContent !== '正在思考') label.textContent = '正在思考';
      label.classList.add('fx-shimmer-text');
      var t = sec + 's';
      if (pill.style.display === 'none') pill.style.display = '';
      if (pill.textContent !== t) pill.textContent = t;
    } else {
      label.classList.remove('fx-shimmer-text');
      if (!m.end) m.end = Date.now();
      var dur = Math.max(1, Math.round((m.end - m.start) / 1000));
      var doneText = '已思考（用时 ' + dur + ' 秒）';
      if (label.textContent !== doneText) label.textContent = doneText;
      if (pill.style.display !== 'none') pill.style.display = 'none';
    }
    area.classList.toggle('fx-external-body', true);
  }

  function updateThinkTickers() {
    var heads = document.querySelectorAll('.fx-think-head.fx-thinking');
    var nativeAreas = document.querySelectorAll('.area-_3d93a.fx-thinking');
    heads.forEach(function (head) {
      var area = head.nextElementSibling;
      if (area && area.classList.contains('area-_3d93a')) renderThinkHead(head, area);
    });
    nativeAreas.forEach(function (area) {
      var row = area.querySelector('.title-_3d93a');
      if (!row) return;
      var m = getThinkMeta(area);
      var sec = Math.max(0, Math.floor((Date.now() - m.start) / 1000));
      var pill = row.querySelector('.fx-think-time');
      var txt = sec + 's';
      if (!pill) {
        pill = document.createElement('span');
        pill.className = 'fx-think-time';
        pill.textContent = txt;
        row.insertBefore(pill, row.querySelector(':scope > svg:last-child') || null);
      } else if (pill.textContent !== txt) {
        pill.textContent = txt;
      }
    });
    if (heads.length === 0 && nativeAreas.length === 0 && thinkTickHandle) {
      clearInterval(thinkTickHandle);
      thinkTickHandle = null;
    }
  }

  function enhanceThinking() {
    // 清理已脱离或已不再需要的补齐标题栏
    document.querySelectorAll('.fx-think-head').forEach(function (h) {
      var next = h.nextElementSibling;
      if (!next || !next.classList.contains('area-_3d93a') || next.querySelector(':scope > .title-_3d93a')) {
        if (next) next.classList.remove('fx-user-collapsed', 'fx-external-body');
        h.remove();
      }
    });

    var sawActive = false;
    document.querySelectorAll('.area-_3d93a').forEach(function (area) {
      var nativeRow = area.querySelector(':scope > .title-_3d93a');
      var hasThinking = !!area.querySelector('.content-_3d93a') || !!nativeRow;
      if (!hasThinking) return;
      var active = nativeRow
        ? !!(nativeRow.querySelector('.shimmer-_3d93a') || area.querySelector('.dotInner-_3d93a:not(.inactive-_3d93a)'))
        : !!(area.querySelector('.dotInner-_3d93a:not(.inactive-_3d93a)') || area.classList.contains('fx-thinking-init'));

      // 如果流式思考正在推进内容且蓝点仍亮，即为活跃；若内容不再变化由 dotInner 类判断
      if (!nativeRow) {
        var activeDot = !!area.querySelector('.dotInner-_3d93a:not(.inactive-_3d93a)');
        active = activeDot;
      }

      var wasActive = area.classList.contains('fx-thinking');
      if (!area.classList.contains('fx-think')) area.classList.add('fx-think');
      area.classList.toggle('fx-thinking', active);

      // 思考结束瞬间自动收起（模仿 Kimi 默认折叠思考过程，专注阅读正文；每次思考只触发一次）
      if (active) area.dataset.fxWasActive = '1';
      if (area.dataset.fxWasActive === '1' && !active) {
        delete area.dataset.fxWasActive;
        if (nativeRow) {
          if (!area.classList.contains('fx-collapsed')) nativeRow.click();
        } else {
          area.classList.add('fx-user-collapsed');
        }
      }

      if (nativeRow) {
        var collapsed = !area.querySelector('.content-_3d93a');
        area.classList.toggle('fx-collapsed', collapsed);
        if (!active) {
          var oldPill = nativeRow.querySelector('.fx-think-time');
          if (oldPill) oldPill.remove();
        }
      } else {
        // 原应用未渲染标题栏时，外挂一枚完全等价的 Kimi 风标题栏
        var head = area.previousElementSibling;
        if (!head || !head.classList.contains('fx-think-head')) {
          head = buildThinkHead();
          area.parentNode.insertBefore(head, area);
        }
        head._setArea(area);
        renderThinkHead(head, area);
      }
      if (active) sawActive = true;
    });

    if (sawActive) {
      updateThinkTickers();
      if (!thinkTickHandle) thinkTickHandle = setInterval(updateThinkTickers, 500);
    }
  }

  function runEnhance() {
    if (!document.body) return;
    mountPaperGrain();
    enhanceWelcome();
    enhanceMessages();
    enhanceThinking();
    mountMotionButton();
  }

  function init() {
    var enabled = true;
    try { enabled = localStorage.getItem(MOTION_KEY) !== '0'; } catch (e) {}
    setMotion(enabled, false);
    bindInteractions();
    runEnhance();

    if (typeof MutationObserver === 'function') {
      var observer = new MutationObserver(function () { scheduleEnhance(); });
      observer.observe(document.body, { childList: true, subtree: true });
    } else {
      setInterval(runEnhance, 1000);
    }
  }

  window.AuroraUI = { setMotion: setMotion, runEnhance: runEnhance };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
