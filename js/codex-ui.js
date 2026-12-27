/* sky chat — Codex 风格「模型选择 + 思考强度选择」、多供应商档案与上下文用量提示 */
(function () {
  'use strict';

  var PRESETS = [
    { id: 'deepseek', label: 'DeepSeek 官方', baseUrl: 'https://api.deepseek.com/v1', apiFormat: 'openai', model: 'deepseek-chat' },
    { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', apiFormat: 'openai', model: 'gpt-4o' },
    { id: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', apiFormat: 'anthropic', model: 'claude-sonnet-4-20250514' },
    { id: 'kimi', label: 'Kimi 月之暗面', baseUrl: 'https://api.moonshot.cn/v1', apiFormat: 'openai', model: 'kimi-k2-0711-preview' },
    { id: 'siliconflow', label: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', apiFormat: 'openai', model: 'deepseek-ai/DeepSeek-V3' },
    { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiFormat: 'openai', model: 'openai/gpt-4o' },
    { id: 'ollama', label: 'Ollama 本地', baseUrl: 'http://localhost:11434/v1', apiFormat: 'openai', model: 'qwen2.5:7b' },
  ];

  var DEFAULT_MODELS = ['deepseek-flash', 'deepseek-chat', 'deepseek-reasoner', 'gpt-4o', 'claude-sonnet-4-20250514', 'kimi-k2-0711-preview'];
  var EFFORT_LABELS = { low: '中', medium: '中', high: '高', max: 'Max' };
  var EFFORT_STOPS = ['medium', 'high', 'max'];
  var EFFORT_NAMES = ['Medium', 'High', 'Max'];

  var menu = { el: null, items: [], idx: 0, query: '', raf: 0, anchor: null };
  var modal = { overlay: null, draft: null };
  var syncingKey = false;
  var lastSyncedKey = null;

  function api() { return window.SkyAPI; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function setText(el, t) { if (el && el.textContent !== t) el.textContent = t; }

  function getTextarea() {
    return document.querySelector('.welcome-_1f155 textarea.textarea-ed6f47') || document.querySelector('textarea.textarea-ed6f47');
  }

  function getProfileById(cfg, id) {
    var list = (cfg && cfg.profiles) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function fillProfileSelect(selectEl, cfg, selectedId) {
    if (!selectEl) return;
    var html = (cfg.profiles || []).map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name || (p.builtin ? 'DeepSeek 官方' : '自定义接口')) + '</option>';
    }).join('');
    if (selectEl.innerHTML !== html) selectEl.innerHTML = html;
    if (selectEl.value !== selectedId) selectEl.value = selectedId;
  }

  // ------------------------------------------------------------------
  // 输入框模型 + 思考强度胶囊
  // ------------------------------------------------------------------
  function mountPill() {
    if (!api()) return;
    var cfg = api().getConfig();
    var model = cfg.model || 'deepseek-flash';
    var effLabel = EFFORT_LABELS[cfg.effort] || '中';

    document.querySelectorAll('.toggles-ed6f47').forEach(function (toggles) {
      var pill = toggles.querySelector('.cxm-pill');
      if (!pill) {
        pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'cxm-pill';
        pill.setAttribute('aria-label', '选择模型与思考强度');
        pill.title = '选择模型与思考强度（Ctrl+Shift+M）';
        pill.innerHTML =
          '<span class="cxm-pill-dot"></span>' +
          '<span class="cxm-pill-model"></span>' +
          '<span class="cxm-pill-eff"></span>' +
          '<span class="cxm-pill-caret">▾</span>';
        pill.addEventListener('click', function (e) {
          e.stopPropagation();
          toggleMenu(pill);
        });
        toggles.insertBefore(pill, toggles.firstChild);
      }
      if (toggles.firstElementChild !== pill) toggles.insertBefore(pill, toggles.firstChild);
      setText(pill.querySelector('.cxm-pill-model'), model);
      setText(pill.querySelector('.cxm-pill-eff'), '· ' + effLabel);
      var dot = pill.querySelector('.cxm-pill-dot');
      if (dot) dot.classList.toggle('on', !!cfg.enabled);
      var activeP = getProfileById(cfg, cfg.activeProfileId);
      pill.title = '当前接口：' + (activeP ? activeP.name : '') + '\n模型：' + model + ' · 思考强度：' + effLabel + '\n点击切换（Ctrl+Shift+M）';
      if (menu.el) pill.classList.add('open'); else pill.classList.remove('open');
    });
    updateContextBadge();
  }

  // ------------------------------------------------------------------
  // 上下文用量估算与提示
  // ------------------------------------------------------------------
  function guessContextWindow(model) {
    var m = String(model || '').toLowerCase();
    if (m.indexOf('gemini') !== -1) return 1000000;
    if (m.indexOf('claude') !== -1) return 200000;
    if (m.indexOf('deepseek') !== -1) return 128000;
    if (m.indexOf('gpt-4o') !== -1 || m.indexOf('gpt-4.1') !== -1 || m.indexOf('o3') !== -1 || m.indexOf('o4') !== -1 || m.indexOf('gpt-5') !== -1) return 128000;
    if (m.indexOf('kimi') !== -1 || m.indexOf('moonshot') !== -1) return 131072;
    if (m.indexOf('qwen') !== -1) return 131072;
    return 131072;
  }

  function estimateTokens(s) {
    if (!s) return 0;
    var cjk = (s.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef\uac00-\ud7af]/g) || []).length;
    var other = s.length - cjk;
    return Math.ceil(cjk * 0.95 + other / 3.8);
  }

  function fmtK(n) {
    if (n >= 1000) {
      var v = (n / 1000).toFixed(n >= 10000 ? 0 : 1);
      return v.replace(/\.0$/, '') + 'k';
    }
    return String(n);
  }

  function updateContextBadge() {
    if (!api()) return;
    // 会话视图挂在输入区容器底部，欢迎页挂在输入框与快捷提问列表之间
    var container = document.querySelector('.inputContainer-_5fa77');
    var anchorInput = container ? container.querySelector('.wrapper-ed6f47') : document.querySelector('.welcome-_1f155 .wrapper-ed6f47');
    if (!anchorInput) return;
    var line = container ? container.querySelector(':scope > .cx-ctx-line') : document.querySelector('.welcome-_1f155 > .cx-ctx-line');
    if (!line) {
      line = document.createElement('div');
      line.className = 'cx-ctx-line';
      anchorInput.parentNode.insertBefore(line, anchorInput.nextSibling);
    } else if (line.previousElementSibling !== anchorInput) {
      anchorInput.parentNode.insertBefore(line, anchorInput.nextSibling);
    }

    var badge = line.querySelector('.cx-ctx-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'cx-ctx-badge';
      badge.innerHTML = '<i class="cx-ctx-bar"><b></b></i><span class="cx-ctx-text"></span>';
      line.appendChild(badge);
    }

    var col = document.querySelector('.column-_7ccaf');
    var chatText = '';
    if (col) {
      col.querySelectorAll('.bubble-_4cfe7, .ds-assistant-message-main-content, .ds-think-content').forEach(function (el) {
        chatText += (el.textContent || '') + '\n';
      });
    }
    var ta = getTextarea();
    var draftText = ta ? ta.value : '';
    var chatTokens = estimateTokens(chatText) + 16;
    var draftTokens = estimateTokens(draftText);
    var used = chatTokens + draftTokens;

    var cfg = api().getConfig();
    var model = cfg.model || 'deepseek-flash';
    var win = cfg.contextWindow > 0 ? cfg.contextWindow : guessContextWindow(model);
    var ratio = win > 0 ? used / win : 0;
    var pct = ratio > 0 && ratio < 0.01 ? '<1' : Math.min(999, Math.round(ratio * 100));

    var label = '上下文 ' + fmtK(used) + ' / ' + fmtK(win) + ' · ' + pct + '%';
    var pctFill = Math.min(100, Math.max(3, Math.round(ratio * 100))) + '%';
    var barB = badge.querySelector('b');
    if (barB && barB.style.width !== pctFill) barB.style.width = pctFill;
    setText(badge.querySelector('.cx-ctx-text'), label);
    badge.classList.toggle('warn', ratio >= 0.6 && ratio < 0.85);
    badge.classList.toggle('danger', ratio >= 0.85);

    var tip = model + ' · 上下文占用估算\n对话内容约 ' + chatTokens + ' tokens，输入框草稿约 ' + draftTokens + ' tokens\n当前窗口上限 ' + win + ' tokens（可在「接口设置」的档案中修改）';
    if (ratio >= 0.85) tip += '\n上下文接近上限，建议开启新对话以获得更好效果';
    else if (ratio >= 0.6) tip += '\n上下文已使用超过六成';
    badge.title = tip;
  }

  // ------------------------------------------------------------------
  // Codex 风格模型 + 思考强度下拉面板（顶部带档案切换）
  // ------------------------------------------------------------------
  function positionMenu(anchor) {
    var el = menu.el;
    if (!el || !anchor) return;
    var r = anchor.getBoundingClientRect();
    var vh = window.innerHeight;
    var spaceAbove = r.top - 8;
    var spaceBelow = vh - r.bottom - 8;
    var placeAbove = spaceAbove >= 300 || (spaceAbove >= 235 && spaceAbove >= spaceBelow);
    var avail = (placeAbove ? spaceAbove : spaceBelow) - 6;
    var maxH = Math.max(210, Math.min(420, avail));
    var mhCss = Math.round(maxH) + 'px';
    if (el.style.maxHeight !== mhCss) el.style.maxHeight = mhCss;

    var h = el.offsetHeight;
    var desiredTop = placeAbove ? (r.top - h - 8) : (r.bottom + 8);
    var top = Math.max(8, Math.min(desiredTop, vh - h - 8));
    var topCss = Math.round(top) + 'px';
    if (el.style.top !== topCss) el.style.top = topCss;
    if (el.style.bottom !== 'auto') el.style.bottom = 'auto';

    var mw = el.offsetWidth || 292;
    var left = Math.max(12, Math.min(r.left, window.innerWidth - mw - 12));
    var leftCss = Math.round(left) + 'px';
    if (el.style.left !== leftCss) el.style.left = leftCss;
  }

  function closeMenu() {
    if (menu.raf) { cancelAnimationFrame(menu.raf); menu.raf = 0; }
    menu.anchor = null;
    if (menu.el) { menu.el.remove(); menu.el = null; }
    document.querySelectorAll('.cxm-pill.open').forEach(function (p) { p.classList.remove('open'); });
  }

  function toggleMenu(anchor) {
    if (menu.el) { closeMenu(); return; }
    openMenu(anchor || document.querySelector('.cxm-pill'));
  }

  function openMenu(anchor) {
    closeMenu();
    if (!anchor) return;

    var el = document.createElement('div');
    el.className = 'cxm-menu';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', '模型与思考强度选择');
    el.innerHTML =
      '<div class="cxm-profile-row">' +
        '<span class="cxm-profile-label">接口</span>' +
        '<select class="cxm-profile-select" aria-label="切换接口档案"></select>' +
        '<button type="button" class="cxm-mini-btn" data-act="newProfile" title="新建接口档案">＋</button>' +
      '</div>' +
      '<div class="cxm-head">' +
        '<span class="cxm-title">模型</span>' +
        '<div class="cxm-head-right">' +
          '<button type="button" class="cxm-api-link" data-act="api">接口设置</button>' +
          '<button type="button" class="cxm-x-btn" data-act="close" aria-label="关闭">✕</button>' +
        '</div>' +
      '</div>' +
      '<div class="cxm-search-wrap"><input class="cxm-search" type="text" placeholder="搜索或输入模型 ID…" spellcheck="false" /></div>' +
      '<div class="cxm-list"></div>' +
      '<div class="cxm-divider"></div>' +
      '<div class="cxm-eff-box">' +
        '<div class="cxm-eff-head"><span>思考强度</span><span class="cxm-eff-hint">拖动滑块调节</span></div>' +
        '<div class="cxs-stage">' +
          '<div class="cxs-bubble">' +
            '<div class="cxs-bubble-title">Medium</div>' +
            '<button type="button" class="cxs-bubble-model" title="点击切换模型"><span class="cxs-bm-text"></span><span class="cxs-bm-arrow">›</span></button>' +
          '</div>' +
          '<div class="cxs-track-wrap" tabindex="0" role="slider" aria-label="思考强度滑块" aria-valuemin="0" aria-valuemax="2">' +
            '<div class="cxs-track"><div class="cxs-track-fill"></div></div>' +
            '<span class="cxs-tick" style="left:0%"></span>' +
            '<span class="cxs-tick" style="left:50%"></span>' +
            '<span class="cxs-tick" style="left:100%"></span>' +
            '<div class="cxs-thumb"></div>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="cxm-foot">' +
        '<span>↑↓ 选择 · Enter 确认</span>' +
        '<span><span class="cxm-kbd">Ctrl+Shift+M</span></span>' +
      '</div>';

    document.body.appendChild(el);
    menu.el = el;
    anchor.classList.add('open');

    var w = Math.min(292, window.innerWidth - 24);
    el.style.width = w + 'px';
    menu.anchor = anchor;
    positionMenu(anchor);
    var follow = function () {
      if (!menu.el) return;
      positionMenu(menu.anchor || anchor);
      menu.raf = requestAnimationFrame(follow);
    };
    menu.raf = requestAnimationFrame(follow);

    var input = el.querySelector('.cxm-search');
    var listEl = el.querySelector('.cxm-list');
    var profileSel = el.querySelector('.cxm-profile-select');
    menu.query = '';
    menu.idx = 0;

    function refreshProfileRow() {
      var cfg = api().getConfig();
      fillProfileSelect(profileSel, cfg, cfg.activeProfileId);
    }

    var trackWrap = el.querySelector('.cxs-track-wrap');
    var stage = el.querySelector('.cxs-stage');

    function refreshEff() {
      var cfg = api().getConfig();
      var eff = (cfg.effort === 'low') ? 'medium' : (EFFORT_STOPS.indexOf(cfg.effort) !== -1 ? cfg.effort : 'medium');
      var idx = EFFORT_STOPS.indexOf(eff);
      var frac = idx / (EFFORT_STOPS.length - 1);

      // 手柄中心在滑轨左右内缘（各留 12px 边距）之间滑动；蓝填充恰好到手柄中心
      var wrapW = trackWrap.clientWidth || 250;
      var inset = 12;
      var innerW = Math.max(1, wrapW - inset * 2);
      var thumbX = inset + frac * innerW;
      el.querySelector('.cxs-thumb').style.left = Math.round(thumbX) + 'px';
      el.querySelector('.cxs-track-fill').style.width = (thumbX / Math.max(1, wrapW) * 100).toFixed(2) + '%';

      // 手柄左侧蓝段上的点是浅色，右侧灰段上的点是深灰
      el.querySelectorAll('.cxs-tick').forEach(function (t, i) {
        var f = i / (EFFORT_STOPS.length - 1);
        var tx = inset + f * innerW;
        t.style.left = Math.round(tx) + 'px';
        t.classList.toggle('off', i > idx);
      });

      el.querySelector('.cxs-bubble-title').textContent = EFFORT_NAMES[idx];
      setText(el.querySelector('.cxs-bm-text'), cfg.model || 'deepseek-flash');
      trackWrap.setAttribute('aria-valuenow', String(idx));
      trackWrap.setAttribute('aria-valuetext', EFFORT_NAMES[idx]);

      // 气泡中心尽量对准手柄，边缘收在滑块区域内
      var stageRect = stage.getBoundingClientRect();
      var trackRect = trackWrap.getBoundingClientRect();
      var thumbInStageX = (trackRect.left - stageRect.left) + thumbX;
      var minX = 58;
      var maxX = Math.max(minX, stage.clientWidth - 58);
      var bx = Math.max(minX, Math.min(maxX, thumbInStageX));
      el.querySelector('.cxs-bubble').style.left = Math.round(bx) + 'px';
    }

    function setEffortIndex(idx) {
      idx = Math.max(0, Math.min(EFFORT_STOPS.length - 1, Math.round(idx)));
      api().saveConfig({ effort: EFFORT_STOPS[idx] });
      refreshEff();
      mountPill();
    }

    function idxFromPointer(clientX) {
      var r = trackWrap.getBoundingClientRect();
      var inset = 12;
      var frac = (clientX - r.left - inset) / Math.max(1, r.width - inset * 2);
      return Math.round(Math.max(0, Math.min(1, frac)) * (EFFORT_STOPS.length - 1));
    }

    var dragging = false;
    trackWrap.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      trackWrap.classList.add('dragging');
      try { trackWrap.setPointerCapture(e.pointerId); } catch (err) {}
      trackWrap.focus({ preventScroll: true });
      setEffortIndex(idxFromPointer(e.clientX));
    });
    trackWrap.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var idx = idxFromPointer(e.clientX);
      var curEff = api().getConfig().effort || 'medium';
      if (curEff === 'low') curEff = 'medium';
      if (EFFORT_STOPS[idx] !== curEff) setEffortIndex(idx);
    });
    var endDrag = function () { dragging = false; trackWrap.classList.remove('dragging'); };
    trackWrap.addEventListener('pointerup', endDrag);
    trackWrap.addEventListener('pointercancel', endDrag);
    trackWrap.addEventListener('keydown', function (e) {
      var cur = api().getConfig().effort || 'medium';
      if (cur === 'low') cur = 'medium';
      var idx = Math.max(0, EFFORT_STOPS.indexOf(cur));
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setEffortIndex(idx + 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setEffortIndex(idx - 1); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); }
    });

    el.querySelector('.cxs-bubble-model').addEventListener('click', function (e) {
      e.stopPropagation();
      input.focus({ preventScroll: true });
      input.select();
    });

    function compute() {
      var cfg = api().getConfig();
      var pool = [];
      function add(m) { if (m && pool.indexOf(m) === -1) pool.push(m); }
      add(cfg.model);
      (cfg.cachedModels || []).forEach(add);
      DEFAULT_MODELS.forEach(add);
      var q = menu.query.trim().toLowerCase();
      var filtered = pool.filter(function (m) { return !q || m.toLowerCase().indexOf(q) !== -1; });
      menu.items = filtered.slice(0, 80);
      var rawQ = menu.query.trim();
      if (rawQ && menu.items.indexOf(rawQ) === -1) menu.items.unshift(rawQ);
      if (menu.idx >= menu.items.length) menu.idx = Math.max(0, menu.items.length - 1);
      renderItems();
    }

    function renderItems() {
      var cfg = api().getConfig();
      var cur = cfg.model || (cfg.enabled ? '' : 'deepseek-flash');
      if (!menu.items.length) {
        listEl.innerHTML = '<div class="cxm-empty">输入模型 ID 后按 Enter 使用</div>';
        return;
      }
      listEl.innerHTML = menu.items.map(function (m, i) {
        return '<button type="button" class="cxm-item' + (i === menu.idx ? ' hl' : '') + '" data-i="' + i + '">' +
          '<span class="cxm-item-name">' + esc(m) + '</span>' +
          '<span class="cxm-item-check">' + (m === cur ? '✓' : '') + '</span>' +
        '</button>';
      }).join('');
      listEl.querySelectorAll('.cxm-item').forEach(function (row) {
        row.addEventListener('mousedown', function (e) {
          e.preventDefault();
          pickModel(menu.items[Number(row.dataset.i)]);
        });
      });
    }

    function pickModel(m) {
      if (!m) return;
      api().saveConfig({ model: m });
      closeMenu();
      mountPill();
      var ta = getTextarea();
      if (ta) ta.focus({ preventScroll: true });
    }

    profileSel.addEventListener('change', function () {
      api().switchProfile(profileSel.value);
      refreshProfileRow();
      refreshEff();
      compute();
      mountPill();
    });

    input.addEventListener('input', function () {
      menu.query = input.value;
      menu.idx = 0;
      compute();
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); menu.idx = Math.min(menu.items.length - 1, menu.idx + 1); renderItems(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); menu.idx = Math.max(0, menu.idx - 1); renderItems(); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); pickModel(menu.items[menu.idx]); }
      else if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
    });

    el.querySelector('[data-act="api"]').addEventListener('click', function () {
      closeMenu();
      openApiModal();
    });
    el.querySelector('[data-act="newProfile"]').addEventListener('click', function () {
      closeMenu();
      openApiModal(true);
    });
    el.querySelector('[data-act="close"]').addEventListener('click', function () {
      closeMenu();
    });

    refreshProfileRow();
    refreshEff();
    compute();
    setTimeout(function () { input.focus({ preventScroll: true }); }, 10);
  }

  // ------------------------------------------------------------------
  // 接口与档案设置弹窗
  // ------------------------------------------------------------------
  function closeApiModal() {
    if (modal.overlay) { modal.overlay.remove(); modal.overlay = null; }
    modal.draft = null;
  }

  function setStatus(msg, kind) {
    var ov = modal.overlay;
    if (!ov) return;
    var s = ov.querySelector('.cxapi-status');
    s.className = 'cxapi-status' + (kind ? ' ' + kind : '');
    s.textContent = msg || '';
  }

  function loadDraftForProfile(profileId, forceNew) {
    var cfg = api().getConfig();
    var p = !forceNew && profileId ? getProfileById(cfg, profileId) : null;
    if (p) {
      modal.draft = {
        editProfileId: p.id,
        name: p.name || '',
        baseUrl: p.baseUrl || '',
        apiKey: p.apiKey || '',
        apiFormat: p.apiFormat || 'openai',
        model: p.model || '',
        systemPrompt: p.systemPrompt || '',
        cachedModels: (p.cachedModels || []).slice(),
        contextWindow: p.contextWindow || 0,
      };
    } else {
      modal.draft = {
        editProfileId: '',
        name: '新接口',
        baseUrl: '',
        apiKey: '',
        apiFormat: 'openai',
        model: '',
        systemPrompt: '',
        cachedModels: [],
        contextWindow: 0,
      };
    }
    syncFormUI();
  }

  function renderModelRows() {
    var ov = modal.overlay;
    var d = modal.draft;
    if (!ov || !d) return;
    var box = ov.querySelector('.cxapi-models');
    var list = (d.cachedModels || []).slice();
    if (d.model && list.indexOf(d.model) === -1) list.unshift(d.model);
    if (!list.length) { box.innerHTML = ''; box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.innerHTML = list.slice(0, 200).map(function (m) {
      return '<button type="button" class="cxapi-mrow' + (m === d.model ? ' sel' : '') + '" data-m="' + esc(m) + '">' +
        '<span>' + esc(m) + '</span><span>' + (m === d.model ? '✓ 当前' : '') + '</span></button>';
    }).join('');
    box.querySelectorAll('.cxapi-mrow').forEach(function (row) {
      row.addEventListener('click', function () {
        d.model = row.dataset.m;
        ov.querySelector('[data-f="model"]').value = d.model;
        renderModelRows();
      });
    });
  }

  function syncFormUI() {
    var ov = modal.overlay;
    var d = modal.draft;
    if (!ov || !d) return;
    var cfg = api().getConfig();
    fillProfileSelect(ov.querySelector('[data-f="profileSelect"]'), cfg, d.editProfileId || '__new__');
    // 新建档案时在下拉里插入临时项
    var sel = ov.querySelector('[data-f="profileSelect"]');
    if (!d.editProfileId && !sel.querySelector('option[value="__new__"]')) {
      var opt = document.createElement('option');
      opt.value = '__new__';
      opt.textContent = '＋ 新建接口档案（未保存）';
      sel.appendChild(opt);
      sel.value = '__new__';
    }

    var isOfficial = d.editProfileId === 'official';
    ov.querySelector('[data-f="pname"]').value = d.name || '';
    ov.querySelector('[data-f="pname"]').disabled = isOfficial;
    ov.querySelector('[data-f="baseUrl"]').value = d.baseUrl || '';
    ov.querySelector('[data-f="apiKey"]').value = d.apiKey || '';
    ov.querySelector('[data-f="apiFormat"]').value = d.apiFormat || 'openai';
    ov.querySelector('[data-f="model"]').value = d.model || '';
    ov.querySelector('[data-f="contextWindow"]').value = d.contextWindow || 0;

    ov.querySelector('[data-f="baseUrl"]').disabled = isOfficial;
    ov.querySelector('[data-f="apiKey"]').disabled = isOfficial;
    ov.querySelector('[data-f="apiFormat"]').disabled = isOfficial;
    ov.querySelector('[data-f="preset"]').disabled = isOfficial;
    ov.querySelector('[data-act="fetch"]').disabled = isOfficial;
    ov.querySelector('[data-act="test"]').disabled = isOfficial;
    ov.querySelector('[data-act="delete"]').disabled = isOfficial || !d.editProfileId;

    ov.querySelector('.cxapi-official-hint').style.display = isOfficial ? '' : 'none';
    renderModelRows();
  }

  function openApiModal(createNew) {
    closeMenu();
    closeApiModal();

    var cfg = api().getConfig();
    var ov = document.createElement('div');
    ov.className = 'cxapi-overlay';
    ov.innerHTML =
      '<div class="cxapi-modal" role="dialog" aria-modal="true" aria-label="接口与档案设置">' +
        '<div class="cxapi-bar"><span class="cxapi-title">接口与档案</span><button type="button" class="cxapi-close" aria-label="关闭">✕</button></div>' +
        '<div class="cxapi-profile-box">' +
          '<div class="cxapi-profile-bar">' +
            '<select class="cxapi-select" data-f="profileSelect" aria-label="选择接口档案"></select>' +
            '<button type="button" class="cxapi-btn-xs" data-act="new">＋ 新建</button>' +
            '<button type="button" class="cxapi-btn-xs" data-act="delete">删除</button>' +
          '</div>' +
        '</div>' +
        '<div class="cxapi-field">' +
          '<div class="cxapi-label"><span>档案名称</span><span>用于在切换列表中识别</span></div>' +
          '<input class="cxapi-input" type="text" data-f="pname" placeholder="例如 Kimi 月之暗面" style="font-family:var(--fx-font-sans)" />' +
        '</div>' +
        '<div class="cxapi-official-hint" style="display:none;margin-bottom:12px;font-size:12px;color:var(--fx-muted)">内置 DeepSeek 官方接口走原生通道，可单独设置该档案默认使用的模型。</div>' +
        '<div class="cxapi-field">' +
          '<div class="cxapi-label"><span>供应商预设</span><span>自动填充地址与协议</span></div>' +
          '<select class="cxapi-select" data-f="preset"><option value="">选择预设快速填充…</option>' +
            PRESETS.map(function (p) { return '<option value="' + p.id + '">' + esc(p.label) + '</option>'; }).join('') +
          '</select>' +
        '</div>' +
        '<div class="cxapi-field">' +
          '<div class="cxapi-label"><span>Base URL</span><span>API 根地址</span></div>' +
          '<input class="cxapi-input" type="text" data-f="baseUrl" placeholder="https://api.example.com/v1" spellcheck="false" />' +
        '</div>' +
        '<div class="cxapi-field">' +
          '<div class="cxapi-label"><span>API Key</span><span>仅保存在本机浏览器</span></div>' +
          '<div class="cxapi-key-wrap">' +
            '<input class="cxapi-input" type="password" data-f="apiKey" placeholder="sk-..." autocomplete="off" spellcheck="false" />' +
            '<button type="button" class="cxapi-eye" data-act="eye">显示</button>' +
          '</div>' +
        '</div>' +
        '<div class="cxapi-field">' +
          '<div class="cxapi-label"><span>上游协议格式</span><span>OpenAI / Anthropic</span></div>' +
          '<select class="cxapi-select" data-f="apiFormat"><option value="openai">OpenAI 兼容（/chat/completions）</option><option value="anthropic">Anthropic 兼容（/messages）</option></select>' +
        '</div>' +
        '<div class="cxapi-field">' +
          '<div class="cxapi-label"><span>默认模型 ID</span><span>拉取列表后可点选</span></div>' +
          '<div class="cxapi-fetch-row">' +
            '<input class="cxapi-input" type="text" data-f="model" placeholder="输入或选择模型，如 gpt-4o" spellcheck="false" style="flex:1" />' +
            '<button type="button" class="cxapi-btn" data-act="fetch">拉取模型</button>' +
          '</div>' +
          '<div class="cxapi-models hidden"></div>' +
        '</div>' +
        '<div class="cxapi-field">' +
          '<div class="cxapi-label"><span>上下文窗口（tokens）</span><span>填 0 按模型自动估算</span></div>' +
          '<input class="cxapi-input" type="number" min="0" step="1000" data-f="contextWindow" placeholder="0" />' +
        '</div>' +
        '<div class="cxapi-status"></div>' +
        '<div class="cxapi-actions">' +
          '<button type="button" class="cxapi-btn" data-act="test">测试连接</button>' +
          '<button type="button" class="cxapi-btn" data-act="cancel">取消</button>' +
          '<button type="button" class="cxapi-btn cxapi-btn-primary" data-act="save">保存并启用</button>' +
        '</div>' +
        '<div class="cxapi-note">档案各自保存独立的 Base URL、Key、默认模型与上下文窗口。上下文用量估算按当前对话文本与输入草稿计算，仅供参考。</div>' +
      '</div>';

    document.body.appendChild(ov);
    modal.overlay = ov;

    loadDraftForProfile(cfg.activeProfileId || 'official', false);
    if (createNew) loadDraftForProfile('', true);

    ov.addEventListener('pointerdown', function (e) { if (e.target === ov) closeApiModal(); });
    ov.querySelector('.cxapi-close').addEventListener('click', closeApiModal);
    ov.querySelector('[data-act="cancel"]').addEventListener('click', closeApiModal);

    ov.querySelector('[data-f="profileSelect"]').addEventListener('change', function (e) {
      var v = e.target.value;
      if (v === '__new__') loadDraftForProfile('', true);
      else loadDraftForProfile(v, false);
    });

    ov.querySelector('[data-act="new"]').addEventListener('click', function () {
      loadDraftForProfile('', true);
      setStatus('正在新建档案：填写地址与 Key 后点击「保存并启用」');
    });

    ov.querySelector('[data-act="delete"]').addEventListener('click', function () {
      var id = modal.draft.editProfileId;
      if (!id || id === 'official') return;
      var p = getProfileById(api().getConfig(), id);
      if (!confirm('确定删除接口档案「' + (p ? p.name : id) + '」？只删除本机保存的接口配置，不影响聊天记录。')) return;
      api().deleteProfile(id);
      loadDraftForProfile(api().getConfig().activeProfileId, false);
      mountPill();
      setStatus('已删除该档案');
    });

    ov.querySelector('[data-f="preset"]').addEventListener('change', function (e) {
      var p = PRESETS.filter(function (x) { return x.id === e.target.value; })[0];
      if (!p) return;
      ov.querySelector('[data-f="baseUrl"]').value = p.baseUrl;
      ov.querySelector('[data-f="apiFormat"]').value = p.apiFormat;
      ov.querySelector('[data-f="model"]').value = p.model;
      modal.draft.model = p.model;
      if (!modal.draft.name || modal.draft.name === '新接口') ov.querySelector('[data-f="pname"]').value = p.label;
      renderModelRows();
      setStatus('已填入「' + p.label + '」预设');
    });

    ov.querySelector('[data-f="model"]').addEventListener('input', function (e) {
      modal.draft.model = e.target.value.trim();
      renderModelRows();
    });

    ov.querySelector('[data-act="eye"]').addEventListener('click', function (e) {
      var inp = ov.querySelector('[data-f="apiKey"]');
      var pw = inp.type === 'password';
      inp.type = pw ? 'text' : 'password';
      e.currentTarget.textContent = pw ? '隐藏' : '显示';
    });

    function collect() {
      var d = modal.draft;
      d.name = ov.querySelector('[data-f="pname"]').value.trim();
      d.baseUrl = ov.querySelector('[data-f="baseUrl"]').value.trim();
      d.apiKey = ov.querySelector('[data-f="apiKey"]').value.trim();
      d.apiFormat = ov.querySelector('[data-f="apiFormat"]').value;
      d.model = ov.querySelector('[data-f="model"]').value.trim();
      d.contextWindow = Math.max(0, parseInt(ov.querySelector('[data-f="contextWindow"]').value, 10) || 0);
      return d;
    }

    ov.querySelector('[data-act="fetch"]').addEventListener('click', function () {
      var d = collect();
      var btn = ov.querySelector('[data-act="fetch"]');
      btn.disabled = true;
      setStatus('正在拉取模型列表…');
      api().fetchModels({ baseUrl: d.baseUrl, apiKey: d.apiKey, apiFormat: d.apiFormat }).then(function (ids) {
        btn.disabled = false;
        d.cachedModels = ids;
        if (!d.model && ids.length) { d.model = ids[0]; ov.querySelector('[data-f="model"]').value = d.model; }
        renderModelRows();
        setStatus('✓ 成功获取 ' + ids.length + ' 个模型，点击列表行即可选择', 'ok');
      }).catch(function (err) {
        btn.disabled = false;
        setStatus('✗ 拉取失败：' + String(err && err.message || err), 'err');
      });
    });

    ov.querySelector('[data-act="test"]').addEventListener('click', function () {
      var d = collect();
      if (!d.baseUrl) { setStatus('请填写 Base URL', 'err'); return; }
      var btn = ov.querySelector('[data-act="test"]');
      btn.disabled = true;
      setStatus('正在测试连接…');
      api().testConnection({ baseUrl: d.baseUrl, apiKey: d.apiKey, apiFormat: d.apiFormat }).then(function (r) {
        btn.disabled = false;
        setStatus('✓ 连接成功 · 耗时 ' + r.ms + 'ms · 可用模型 ' + r.models.length + ' 个', 'ok');
      }).catch(function (err) {
        btn.disabled = false;
        setStatus('✗ 连接失败：' + String(err && err.message || err), 'err');
      });
    });

    ov.querySelector('[data-act="save"]').addEventListener('click', function () {
      var d = collect();
      if (d.editProfileId === 'official') {
        api().switchProfile('official');
        api().saveConfig({ model: d.model, contextWindow: d.contextWindow });
        mountPill();
        closeApiModal();
        return;
      }
      if (!d.baseUrl) { setStatus('Base URL 不能为空', 'err'); return; }
      if (!d.model && d.cachedModels.length) { d.model = d.cachedModels[0]; }
      if (!d.model) { setStatus('请填写或选择一个模型 ID', 'err'); return; }
      var savedId = api().upsertProfile({
        id: d.editProfileId || undefined,
        name: d.name || api().guessProfileName(d.baseUrl),
        baseUrl: d.baseUrl,
        apiKey: d.apiKey,
        apiFormat: d.apiFormat,
        model: d.model,
        systemPrompt: d.systemPrompt,
        cachedModels: d.cachedModels,
        contextWindow: d.contextWindow,
      });
      modal.draft.editProfileId = savedId;
      mountPill();
      closeApiModal();
      if (d.apiKey && (lastSyncedKey !== d.apiKey || !localStorage.getItem('chat-demo:api-key'))) {
        syncNativeKeyToApp(d.apiKey);
      }
    });
  }

  // ------------------------------------------------------------------
  // 原生 Key 内存状态同步（让原应用的发送守卫通过）
  // ------------------------------------------------------------------
  function syncNativeKeyToApp(key) {
    try { localStorage.setItem('chat-demo:api-key', key); } catch (e) {}
    if (syncingKey || lastSyncedKey === key) return;
    syncingKey = true;

    (async function () {
      try {
        await sleep(400);
        var btn = document.querySelector('.settings-ac14ac');
        if (!btn) {
          var openSb = document.querySelector('[aria-label="打开边栏"]');
          if (openSb) { openSb.click(); await sleep(450); btn = document.querySelector('.settings-ac14ac'); }
        }
        if (!btn) { syncingKey = false; return; }

        var existingOv = document.querySelector('.overlay-_83af2');
        if (!existingOv) { btn.click(); await sleep(600); }
        var ov = document.querySelector('.overlay-_83af2');
        if (!ov) { syncingKey = false; return; }

        var dataTab = Array.from(ov.querySelectorAll('.navItem-_85c1b')).find(function (t) { return t.textContent.indexOf('数据管理') !== -1; });
        if (dataTab && !dataTab.classList.contains('navItemActive-_85c1b')) {
          dataTab.click();
          await sleep(350);
          ov = document.querySelector('.overlay-_83af2') || ov;
        }

        var input = ov.querySelector('.apiKeyInput-_85c1b input');
        if (!input) {
          var editBtn = Array.from(ov.querySelectorAll('button')).find(function (b) { return b.textContent.indexOf('修改 API Key') !== -1; });
          if (editBtn) { editBtn.click(); await sleep(300); input = ov.querySelector('.apiKeyInput-_85c1b input'); }
        }
        if (input) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, key);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          await sleep(180);
          var confirm = Array.from(ov.querySelectorAll('button')).find(function (b) { return b.textContent.trim() === '确定' && !b.disabled; });
          if (confirm) confirm.click();
          await sleep(1800);
          lastSyncedKey = key;
        }
        var close = document.querySelector('.overlay-_83af2 [aria-label="关闭"]');
        if (close) close.click();
      } catch (e) {
      } finally {
        syncingKey = false;
      }
    })();
  }

  // ------------------------------------------------------------------
  // 事件与挂载
  // ------------------------------------------------------------------
  var lastInputTick = 0;
  function bindEvents() {
    if (document.documentElement.dataset.cxmBound === '1') return;
    document.documentElement.dataset.cxmBound = '1';

    window.addEventListener('pointerdown', function (e) {
      var t = e.target;
      if (menu.el && !t.closest('.cxm-menu') && !t.closest('.cxm-pill')) closeMenu();
    }, true);

    window.addEventListener('input', function (e) {
      if (e.target && e.target.classList && e.target.classList.contains('textarea-ed6f47')) {
        var now = Date.now();
        if (now - lastInputTick > 300) { lastInputTick = now; updateContextBadge(); }
      }
    }, true);

    window.addEventListener('keydown', function (e) {
      var k = (e.key || '').toLowerCase();
      var mod = e.ctrlKey || e.metaKey;
      if (mod && e.shiftKey && k === 'm') {
        e.preventDefault(); e.stopPropagation();
        toggleMenu(document.querySelector('.cxm-pill'));
        return;
      }
      if (mod && !e.shiftKey && e.key === ',') {
        e.preventDefault(); e.stopPropagation();
        if (modal.overlay) closeApiModal(); else openApiModal();
        return;
      }
      if (e.key === 'Escape') {
        if (menu.el) { closeMenu(); return; }
        if (modal.overlay) { closeApiModal(); return; }
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        var ta = e.target;
        if (ta && ta.classList && ta.classList.contains('textarea-ed6f47')) {
          var v = ta.value.trim();
          if (v === '/model' || v === '/api') {
            e.preventDefault();
            e.stopImmediatePropagation();
            var setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
            if (setter && setter.set) setter.set.call(ta, ''); else ta.value = '';
            ta.dispatchEvent(new Event('input', { bubbles: true }));
            if (v === '/model') openMenu(document.querySelector('.cxm-pill'));
            else openApiModal();
          }
        }
      }
    }, true);

    window.addEventListener('sky-api-config-change', function () {
      mountPill();
      updateContextBadge();
    });
  }

  var scheduled = false;
  function scheduleMount() {
    if (scheduled) return;
    scheduled = true;
    (window.requestAnimationFrame || window.setTimeout)(function () {
      scheduled = false;
      mountPill();
    });
  }

  function init() {
    bindEvents();
    mountPill();
    if (typeof MutationObserver === 'function') {
      var obs = new MutationObserver(scheduleMount);
      obs.observe(document.body, { childList: true, subtree: true });
    }
    setInterval(updateContextBadge, 2000);
    window.addEventListener('resize', closeMenu);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
