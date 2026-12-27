/* sky chat — 第三方 API 转发与协议转换层
 * 在应用自身 fetch 之外做拦截：仅拦截发往 https://api.deepseek.com 的请求。
 * - 未启用第三方时：完全透传官方请求（若指定了自定义 model 则仅改写 model 字段）。
 * - 启用第三方时：支持 OpenAI Chat Completions 与 Anthropic Messages 两种上游协议。
 */
(function () {
  'use strict';

  var CONFIG_KEY = 'sky-chat-api-config';
  var OFFICIAL_HOST = 'https://api.deepseek.com';
  var DB_NAME = 'sky-chat-local';
  var STORE_NAME = 'files';
  var origFetch = window.fetch.bind(window);

  var DEFAULT_CONFIG = {
    enabled: false,
    apiFormat: 'openai', // 'openai' | 'anthropic'
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: '',           // 留空表示跟随官方默认
    effort: 'medium',    // 'low' | 'medium' | 'high'
    systemPrompt: '',
    cachedModels: [],
    contextWindow: 0,    // 0 表示按模型名自动估算
    profiles: [],
    activeProfileId: 'official'
  };

  var PROFILE_FIELDS = ['name', 'baseUrl', 'apiKey', 'apiFormat', 'systemPrompt', 'cachedModels', 'model', 'contextWindow'];

  function makeOfficialProfile(prevOfficial) {
    return {
      id: 'official',
      builtin: true,
      name: 'DeepSeek 官方',
      baseUrl: 'https://api.deepseek.com/anthropic/v1',
      apiFormat: 'anthropic',
      apiKey: '',
      model: (prevOfficial && prevOfficial.model) || '',
      systemPrompt: '',
      cachedModels: (prevOfficial && prevOfficial.cachedModels) || [],
      contextWindow: (prevOfficial && prevOfficial.contextWindow) || 0,
    };
  }

  function guessProfileName(baseUrl) {
    var b = String(baseUrl || '').toLowerCase();
    if (b.indexOf('deepseek') !== -1) return 'DeepSeek';
    if (b.indexOf('openai') !== -1) return 'OpenAI';
    if (b.indexOf('moonshot') !== -1 || b.indexOf('kimi') !== -1) return 'Kimi';
    if (b.indexOf('siliconflow') !== -1) return '硅基流动';
    if (b.indexOf('openrouter') !== -1) return 'OpenRouter';
    if (b.indexOf('anthropic') !== -1) return 'Anthropic';
    if (b.indexOf('localhost') !== -1 || b.indexOf('127.0.0.1') !== -1) return '本地模型';
    return '自定义接口';
  }

  function applyFlatFromProfile(cfg) {
    var list = cfg.profiles || [];
    var p = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === cfg.activeProfileId) { p = list[i]; break; }
    }
    if (!p) p = list[0] || makeOfficialProfile();
    cfg.activeProfileId = p.id;
    cfg.enabled = !p.builtin && p.id !== 'official';
    cfg.baseUrl = p.baseUrl || '';
    cfg.apiKey = p.apiKey || '';
    cfg.apiFormat = p.apiFormat || 'openai';
    cfg.model = p.model || '';
    cfg.systemPrompt = p.systemPrompt || '';
    cfg.cachedModels = p.cachedModels || [];
    cfg.contextWindow = p.contextWindow || 0;
    return cfg;
  }

  function persistRaw(cfg) {
    try { localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg)); } catch (e) {}
    window.dispatchEvent(new CustomEvent('sky-api-config-change', { detail: cfg }));
  }

  function normalizeConfig(parsed, hadRaw) {
    var cfg = Object.assign({}, DEFAULT_CONFIG, parsed || {});
    var existingProfiles = Array.isArray(parsed && parsed.profiles) ? parsed.profiles : [];
    var prevOfficial = existingProfiles.filter(function (p) { return p.id === 'official'; })[0] || null;
    var profiles = [makeOfficialProfile(prevOfficial)];
    existingProfiles.forEach(function (p) {
      if (p && p.id && p.id !== 'official') profiles.push(Object.assign({}, p));
    });

    var activeId = (parsed && parsed.activeProfileId) || '';
    if (!existingProfiles.length && hadRaw && parsed) {
      // 从旧的单份配置迁移：若原先启用过第三方，建一份档案；官方模式下保留当时的模型选择
      if (parsed.enabled || parsed.baseUrl || parsed.model) {
        var mId = 'p_migrated';
        profiles.push({
          id: mId,
          name: guessProfileName(parsed.baseUrl),
          baseUrl: parsed.baseUrl || '',
          apiKey: parsed.apiKey || '',
          apiFormat: parsed.apiFormat || 'openai',
          model: parsed.model || '',
          systemPrompt: parsed.systemPrompt || '',
          cachedModels: parsed.cachedModels || [],
          contextWindow: parsed.contextWindow || 0,
        });
        if (parsed.enabled) activeId = mId;
        else {
          profiles[0].model = parsed.model || '';
          activeId = 'official';
        }
      }
    }

    cfg.profiles = profiles;
    cfg.activeProfileId = activeId || 'official';
    return applyFlatFromProfile(cfg);
  }

  function getConfig() {
    try {
      var raw = localStorage.getItem(CONFIG_KEY);
      if (!raw) return normalizeConfig(null, false);
      return normalizeConfig(JSON.parse(raw), true);
    } catch (e) {
      return normalizeConfig(null, false);
    }
  }

  function saveConfig(patch) {
    patch = patch || {};
    var prev = getConfig();
    var merged = Object.assign({}, prev, patch);
    // 若修改了属于档案的内容字段，同步写回当前档案，保证切换档案时能记住各自模型
    var touchesProfile = PROFILE_FIELDS.some(function (k) { return Object.prototype.hasOwnProperty.call(patch, k); });
    if (touchesProfile && Array.isArray(merged.profiles)) {
      merged.profiles = merged.profiles.map(function (p) {
        if (p.id !== merged.activeProfileId) return p;
        var copy = Object.assign({}, p);
        PROFILE_FIELDS.forEach(function (k) {
          if (Object.prototype.hasOwnProperty.call(patch, k)) copy[k] = patch[k];
        });
        return copy;
      });
    }
    persistRaw(merged);
    return merged;
  }

  function switchProfile(id) {
    var cfg = getConfig();
    var exists = (cfg.profiles || []).some(function (p) { return p.id === id; });
    if (!exists) return cfg;
    cfg.activeProfileId = id;
    applyFlatFromProfile(cfg);
    persistRaw(cfg);
    return cfg;
  }

  function upsertProfile(data) {
    var cfg = getConfig();
    var isNew = !data.id || !(cfg.profiles || []).some(function (p) { return p.id === data.id; });
    var id = isNew ? ('p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)) : data.id;
    var profile = {
      id: id,
      builtin: false,
      name: data.name || '自定义接口',
      baseUrl: data.baseUrl || '',
      apiKey: data.apiKey || '',
      apiFormat: data.apiFormat || 'openai',
      model: data.model || '',
      systemPrompt: data.systemPrompt || '',
      cachedModels: data.cachedModels || [],
      contextWindow: Number(data.contextWindow) || 0,
    };
    if (isNew) cfg.profiles.push(profile);
    else {
      cfg.profiles = cfg.profiles.map(function (p) { return p.id === id ? Object.assign({}, p, profile, { builtin: p.builtin }) : p; });
    }
    cfg.activeProfileId = id;
    applyFlatFromProfile(cfg);
    persistRaw(cfg);
    return id;
  }

  function deleteProfile(id) {
    if (!id || id === 'official') return false;
    var cfg = getConfig();
    cfg.profiles = (cfg.profiles || []).filter(function (p) { return p.id !== id; });
    if (cfg.activeProfileId === id) cfg.activeProfileId = 'official';
    applyFlatFromProfile(cfg);
    persistRaw(cfg);
    return true;
  }

  function cleanBase(base) {
    return String(base || '').trim().replace(/\/+$/, '');
  }

  function resolveUrl(base, kind) {
    var b = cleanBase(base);
    if (kind === 'openai') {
      if (b.endsWith('/chat/completions')) return b;
      if (b.endsWith('/v1')) return b + '/chat/completions';
      return b + '/v1/chat/completions';
    }
    if (kind === 'anthropic') {
      if (b.endsWith('/messages')) return b;
      if (b.endsWith('/v1')) return b + '/messages';
      return b + '/v1/messages';
    }
    // models
    if (b.endsWith('/models')) return b;
    if (b.endsWith('/v1')) return b + '/models';
    return b + '/v1/models';
  }

  function authHeaders(cfg, extra) {
    var h = Object.assign({}, extra || {});
    if (cfg.apiFormat === 'anthropic') {
      h['x-api-key'] = cfg.apiKey || '';
      h['anthropic-version'] = '2023-06-01';
      h['Authorization'] = 'Bearer ' + (cfg.apiKey || '');
    } else {
      if (cfg.apiKey) h['Authorization'] = 'Bearer ' + cfg.apiKey;
    }
    return h;
  }

  // 本地附件暂存（IndexedDB），避免上传到 DeepSeek 的 file_id 在第三方失效
  function openDB() {
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }

  function putLocalFile(rec) {
    return openDB().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(rec);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    });
  }

  function getLocalFiles(ids) {
    return openDB().then(function (db) {
      var map = {};
      if (!db || !ids.length) return map;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(STORE_NAME, 'readonly');
          var store = tx.objectStore(STORE_NAME);
          var pending = ids.length;
          ids.forEach(function (id) {
            var r = store.get(id);
            r.onsuccess = function () {
              if (r.result) map[id] = r.result;
              if (--pending === 0) resolve(map);
            };
            r.onerror = function () { if (--pending === 0) resolve(map); };
          });
        } catch (e) { resolve(map); }
      });
    });
  }

  function deleteLocalFile(id) {
    return openDB().then(function (db) {
      if (!db) return;
      try {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
      } catch (e) {}
    });
  }

  function readFileAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  function handleLocalFileUpload(init) {
    var body = init && init.body;
    if (!(body instanceof FormData)) {
      return Promise.resolve(jsonResponse({ error: { message: '文件上传格式不受支持' } }, 400));
    }
    var file = body.get('file');
    if (!file || typeof file.arrayBuffer !== 'function') {
      return Promise.resolve(jsonResponse({ error: { message: '未找到文件内容' } }, 400));
    }
    var id = 'fxf_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    var isImage = (file.type || '').indexOf('image/') === 0;
    var recPromise = isImage
      ? readFileAsDataURL(file).then(function (dataUrl) {
          return { id: id, name: file.name, kind: 'image', dataUrl: dataUrl, mediaType: file.type || 'image/png' };
        })
      : file.text().then(function (text) {
          var trimmed = text.length > 120000 ? text.slice(0, 120000) + '\n\n…（文件过长，已截取前 12 万字符）' : text;
          return { id: id, name: file.name, kind: 'text', text: trimmed, mediaType: file.type || 'text/plain' };
        });

    return recPromise.then(function (rec) {
      return putLocalFile(rec).then(function () {
        return jsonResponse({ id: id, object: 'file', filename: file.name, bytes: file.size || 0 });
      });
    });
  }

  function collectFileIds(messages) {
    var set = {};
    (messages || []).forEach(function (m) {
      if (!Array.isArray(m.content)) return;
      m.content.forEach(function (b) {
        if (b && b.source && b.source.type === 'file' && b.source.file_id) set[b.source.file_id] = true;
      });
    });
    return Object.keys(set);
  }

  function textOnlyContent(blocks) {
    var texts = [];
    (blocks || []).forEach(function (b) {
      if (b && b.type === 'text' && typeof b.text === 'string') texts.push(b.text);
    });
    return texts.join('\n');
  }

  function extractTitle(body) {
    var msgs = body.messages || [];
    for (var i = 0; i < msgs.length; i++) {
      if (msgs[i].role === 'user') {
        var s = typeof msgs[i].content === 'string' ? msgs[i].content : textOnlyContent(msgs[i].content);
        s = s.replace(/\s+/g, ' ').trim();
        if (s) return s.slice(0, 24);
      }
    }
    return '';
  }

  function systemText(system) {
    if (!system) return '';
    if (typeof system === 'string') return system;
    if (Array.isArray(system)) return textOnlyContent(system);
    return '';
  }

  // Anthropic 消息块 -> OpenAI 消息（先解析本地附件）
  function toOpenAIMessages(body, cfg, fileMap) {
    var out = [];
    var sys = cfg.systemPrompt && cfg.systemPrompt.trim()
      ? cfg.systemPrompt.trim()
      : systemText(body.system).replace('该助手为DeepSeek，由深度求索公司创造。', '你是 sky chat，一个清晰、诚实、乐于助人的 AI 助手。');
    if (sys) out.push({ role: 'system', content: sys });

    (body.messages || []).forEach(function (m) {
      if (typeof m.content === 'string') {
        out.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content });
        return;
      }
      var parts = [];
      var textAccumulator = [];
      (m.content || []).forEach(function (b) {
        if (!b) return;
        if (b.type === 'text' && typeof b.text === 'string') {
          textAccumulator.push(b.text);
          parts.push({ type: 'text', text: b.text });
        } else if (b.type === 'image' && b.source) {
          var recImg = b.source.file_id ? fileMap[b.source.file_id] : null;
          if (recImg && recImg.dataUrl) parts.push({ type: 'image_url', image_url: { url: recImg.dataUrl } });
        } else if (b.type === 'document' && b.source) {
          var recDoc = b.source.file_id ? fileMap[b.source.file_id] : null;
          if (recDoc && recDoc.kind === 'image' && recDoc.dataUrl) {
            parts.push({ type: 'image_url', image_url: { url: recDoc.dataUrl } });
          } else if (recDoc && recDoc.text) {
            var t = '\n\n[附件：' + (recDoc.name || 'document') + ']\n' + recDoc.text + '\n';
            textAccumulator.push(t);
            parts.push({ type: 'text', text: t });
          } else {
            textAccumulator.push('[历史附件已不在本地缓存中]');
            parts.push({ type: 'text', text: '[历史附件已不在本地缓存中]' });
          }
        }
      });
      if (parts.length === 0) return;
      var allText = parts.every(function (p) { return p.type === 'text'; });
      out.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: allText ? textAccumulator.join('') : parts });
    });
    return out;
  }

  // 将本地附件转成内联 base64 / 文本块，供 Anthropic 兼容上游使用
  function inlineForAnthropic(body, fileMap) {
    return (body.messages || []).map(function (m) {
      if (!Array.isArray(m.content)) return m;
      var blocks = [];
      m.content.forEach(function (b) {
        if (!b || !b.source || b.source.type !== 'file') {
          if (b && b.type !== 'thinking') blocks.push(b); // 清理第三方不识别的 signature/thinking 块按需保留
          return;
        }
        var rec = fileMap[b.source.file_id];
        if (!rec) {
          blocks.push({ type: 'text', text: '[历史附件已不在本地缓存中]' });
        } else if (rec.kind === 'image' && rec.dataUrl) {
          var base64 = rec.dataUrl.split(',')[1] || '';
          blocks.push({ type: 'image', source: { type: 'base64', media_type: rec.mediaType || 'image/png', data: base64 } });
        } else {
          blocks.push({ type: 'text', text: '\n\n[附件：' + (rec.name || 'document') + ']\n' + (rec.text || '') + '\n' });
        }
      });
      return { role: m.role, content: blocks.length ? blocks : '' };
    });
  }

  function jsonResponse(obj, status) {
    return new Response(JSON.stringify(obj), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  function sseEvent(type, payload) {
    return 'event: ' + type + '\ndata: ' + JSON.stringify(payload) + '\n\n';
  }

  function mapStopReason(reason) {
    switch (reason) {
      case 'length': return 'max_tokens';
      case 'tool_calls':
      case 'function_call': return 'tool_use';
      case 'content_filter': return 'refusal';
      case 'stop':
      default: return 'end_turn';
    }
  }

  // 把 OpenAI chat.completion.chunk SSE 流包装为 Anthropic Messages SSE 流
  function wrapOpenAIStreamAsAnthropic(upstreamBody, signal, modelName, title) {
    var encoder = new TextEncoder();
    var decoder = new TextDecoder();
    var reader = upstreamBody.getReader();

    var onAbort = function () {
      reader.cancel().catch(function () {});
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    return new ReadableStream({
      start: function (controller) {
        var buffer = '';
        var started = false;
        var closed = false;
        var currentType = null; // 'thinking' | 'text' | null
        var index = -1;
        var lastFinish = null;
        var usageOut = { input_tokens: 0, output_tokens: 0 };
        var firstChunkId = 'msg_sky_' + Math.random().toString(36).slice(2, 10);
        var dataLines = [];

        function send(type, obj) {
          if (closed) return;
          controller.enqueue(encoder.encode(sseEvent(type, obj)));
        }
        function ensureMessageStart() {
          if (started) return;
          started = true;
          send('message_start', {
            type: 'message_start',
            message: {
              id: firstChunkId, type: 'message', role: 'assistant',
              content: [], model: modelName, stop_reason: null,
              usage: { input_tokens: usageOut.input_tokens || 0, output_tokens: 0 },
            },
          });
        }
        function closeBlock() {
          if (currentType !== null) {
            send('content_block_stop', { type: 'content_block_stop', index: index });
            currentType = null;
          }
        }
        function openBlock(kind) {
          if (currentType === kind) return;
          closeBlock();
          index += 1;
          currentType = kind;
          if (kind === 'thinking') {
            send('content_block_start', { type: 'content_block_start', index: index, content_block: { type: 'thinking', thinking: '' } });
          } else {
            send('content_block_start', { type: 'content_block_start', index: index, content_block: { type: 'text', text: '' } });
          }
        }
        function handleDeltaPayload(obj) {
          if (!obj || typeof obj !== 'object') return;
          if (obj.id) firstChunkId = obj.id;
          if (obj.usage) {
            if (typeof obj.usage.prompt_tokens === 'number') usageOut.input_tokens = obj.usage.prompt_tokens;
            if (typeof obj.usage.completion_tokens === 'number') usageOut.output_tokens = obj.usage.completion_tokens;
          }
          var choice = obj.choices && obj.choices[0];
          if (!choice) return;
          var d = choice.delta || {};
          var reasoning = (typeof d.reasoning_content === 'string' && d.reasoning_content) ||
                          (typeof d.reasoning === 'string' && d.reasoning) || '';
          if (reasoning) {
            ensureMessageStart();
            openBlock('thinking');
            send('content_block_delta', { type: 'content_block_delta', index: index, delta: { type: 'thinking_delta', thinking: reasoning } });
          }
          if (typeof d.content === 'string' && d.content.length > 0) {
            ensureMessageStart();
            openBlock('text');
            send('content_block_delta', { type: 'content_block_delta', index: index, delta: { type: 'text_delta', text: d.content } });
          }
          if (choice.finish_reason) lastFinish = choice.finish_reason;
        }
        function flushDataLines() {
          if (!dataLines.length) return;
          var raw = dataLines.join('\n');
          dataLines = [];
          if (raw.trim() === '[DONE]') return;
          try { handleDeltaPayload(JSON.parse(raw)); } catch (e) {}
        }
        function finishStream() {
          if (closed) return;
          flushDataLines();
          ensureMessageStart();
          closeBlock();
          send('message_delta', {
            type: 'message_delta',
            delta: { stop_reason: mapStopReason(lastFinish || 'stop'), title: title || undefined },
            usage: { input_tokens: usageOut.input_tokens, output_tokens: usageOut.output_tokens },
          });
          send('message_stop', { type: 'message_stop' });
          closed = true;
          controller.close();
        }

        function pump() {
          reader.read().then(function (r) {
            if (closed) return;
            if (r.done) { finishStream(); return; }
            buffer += decoder.decode(r.value, { stream: true });
            var lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || '';
            for (var i = 0; i < lines.length; i++) {
              var line = lines[i];
              if (line === '') { flushDataLines(); }
              else if (line.indexOf('data:') === 0) {
                var v = line.slice(5);
                dataLines.push(v.charAt(0) === ' ' ? v.slice(1) : v);
              }
            }
            // 兼容只发 data 不空行的简化实现
            pump();
          }).catch(function (err) {
            if (closed) return;
            closed = true;
            try { controller.error(err); } catch (e) {}
          });
        }
        pump();
      },
      cancel: function () {
        closed = true;
        return reader.cancel().catch(function () {});
      },
    });
  }

  // 上游返回非流式 JSON 时也能正常渲染
  function nonStreamOpenAIToSSE(json, modelName, title) {
    var chunks = [];
    var msg = (json.choices && json.choices[0] && json.choices[0].message) || {};
    var reasoning = msg.reasoning_content || msg.reasoning || '';
    var content = msg.content || '';
    var idx = -1;
    chunks.push(sseEvent('message_start', {
      type: 'message_start',
      message: { id: json.id || 'msg_sky', type: 'message', role: 'assistant', content: [], model: modelName, stop_reason: null, usage: { input_tokens: 0, output_tokens: 0 } },
    }));
    if (reasoning) {
      idx += 1;
      chunks.push(sseEvent('content_block_start', { type: 'content_block_start', index: idx, content_block: { type: 'thinking', thinking: '' } }));
      chunks.push(sseEvent('content_block_delta', { type: 'content_block_delta', index: idx, delta: { type: 'thinking_delta', thinking: reasoning } }));
      chunks.push(sseEvent('content_block_stop', { type: 'content_block_stop', index: idx }));
    }
    if (content) {
      idx += 1;
      chunks.push(sseEvent('content_block_start', { type: 'content_block_start', index: idx, content_block: { type: 'text', text: '' } }));
      chunks.push(sseEvent('content_block_delta', { type: 'content_block_delta', index: idx, delta: { type: 'text_delta', text: content } }));
      chunks.push(sseEvent('content_block_stop', { type: 'content_block_stop', index: idx }));
    }
    chunks.push(sseEvent('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: mapStopReason((json.choices && json.choices[0] && json.choices[0].finish_reason) || 'stop'), title: title || undefined },
      usage: { output_tokens: (json.usage && json.usage.completion_tokens) || 0 },
    }));
    chunks.push(sseEvent('message_stop', { type: 'message_stop' }));
    return new Response(chunks.join(''), {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
    });
  }

  // 针对部分供应商不兼容的参数（如 reasoning_effort / max_tokens）做一次自动降级重试
  function doOpenAIRequest(url, cfg, payload, signal) {
    function attempt(p) {
      return origFetch(url, {
        method: 'POST',
        headers: authHeaders(cfg, { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' }),
        body: JSON.stringify(p),
        signal: signal,
      });
    }
    return attempt(payload).then(function (res) {
      if (res.status !== 400) return res;
      return res.clone().text().then(function (text) {
        var lower = text.toLowerCase();
        var next = Object.assign({}, payload);
        var changed = false;
        if (lower.indexOf('reasoning_effort') !== -1) { delete next.reasoning_effort; changed = true; }
        if (lower.indexOf('max_tokens') !== -1 && !lower.includes('max_completion_tokens')) {
          next.max_completion_tokens = next.max_tokens;
          delete next.max_tokens;
          changed = true;
        } else if (lower.indexOf('max_completion_tokens') !== -1 && lower.indexOf('unsupported') !== -1) {
          next.max_tokens = next.max_completion_tokens || next.max_tokens;
          delete next.max_completion_tokens;
          changed = true;
        }
        if (!changed) return res;
        return attempt(next);
      });
    });
  }

  function buildOpenAIPayload(body, cfg, fileMap, stream) {
    var payload = {
      model: cfg.model || body.model,
      messages: toOpenAIMessages(body, cfg, fileMap),
      max_tokens: 8192,
      stream: stream !== false,
    };
    if (payload.stream) payload.stream_options = { include_usage: true };
    var useEffort = cfg.effort || (body.thinking && body.thinking.type === 'enabled' ? 'medium' : '');
    if (useEffort === 'max') useEffort = 'high';
    if (useEffort) payload.reasoning_effort = useEffort;
    return payload;
  }

  function forwardMessages(init, cfg) {
    var raw = JSON.parse((init && typeof init.body === 'string') ? init.body : '{}');
    var ids = collectFileIds(raw.messages);
    return getLocalFiles(ids).then(function (fileMap) {
      var title = extractTitle(raw);

      if (cfg.enabled) {
        if (cfg.apiFormat === 'anthropic') {
          var anthBody = Object.assign({}, raw, {
            model: cfg.model || raw.model,
            stream: true,
            max_tokens: raw.max_tokens || 8192,
            system: cfg.systemPrompt && cfg.systemPrompt.trim() ? cfg.systemPrompt.trim() : systemText(raw.system).replace('该助手为DeepSeek，由深度求索公司创造。', '你是 sky chat，一个清晰、诚实、乐于助人的 AI 助手。'),
            messages: inlineForAnthropic(raw, fileMap),
          });
          delete anthBody.safety_check;
          delete anthBody.tools;
          delete anthBody.title;
          var headers = authHeaders(cfg, { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' });
          return origFetch(resolveUrl(cfg.baseUrl, 'anthropic'), {
            method: 'POST', headers: headers, body: JSON.stringify(anthBody), signal: init.signal,
          });
        }

        // OpenAI 兼容协议
        var url = resolveUrl(cfg.baseUrl, 'openai');
        var payload = buildOpenAIPayload(raw, cfg, fileMap, true);
        return doOpenAIRequest(url, cfg, payload, init.signal).then(function (res) {
          if (!res.ok) return res;
          var ctype = res.headers.get('Content-Type') || '';
          if (ctype.indexOf('text/event-stream') !== -1 && res.body) {
            return new Response(wrapOpenAIStreamAsAnthropic(res.body, init.signal, cfg.model, title), {
              status: 200,
              headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
            });
          }
          return res.json().then(function (j) { return nonStreamOpenAIToSSE(j, cfg.model, title); });
        });
      }

      // 未启用第三方但指定了模型名：仅改写官方请求的 model
      if (cfg.model && raw.model !== cfg.model) {
        var cloned = Object.assign({}, raw, { model: cfg.model });
        return origFetch(OFFICIAL_HOST + '/anthropic/v1/messages', {
          method: 'POST',
          headers: init.headers,
          body: JSON.stringify(cloned),
          signal: init.signal,
        });
      }
      return origFetch(OFFICIAL_HOST + '/anthropic/v1/messages', init);
    });
  }

  // 从任意上游拉取模型列表（OpenAI /v1/models 与 Anthropic /v1/models 均返回 {data:[{id}]}）
  function fetchModelsFor(cfg) {
    var url = resolveUrl(cfg.baseUrl, 'models');
    return origFetch(url, {
      method: 'GET',
      headers: authHeaders(cfg, { 'Accept': 'application/json' }),
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          throw new Error('HTTP ' + res.status + ': ' + (t || res.statusText).slice(0, 160));
        });
      }
      return res.json().then(function (j) {
        var list = Array.isArray(j.data) ? j.data : (Array.isArray(j.models) ? j.models : []);
        var ids = list.map(function (m) {
          if (typeof m === 'string') return m;
          return m && (m.id || m.name);
        }).filter(Boolean);
        return ids;
      });
    });
  }

  // 拦截原应用保存 Key 时的预校验 GET /models：转发到自定义接口做真实校验
  function handleValidation() {
    var cfg = getConfig();
    return fetchModelsFor(cfg).then(function (ids) {
      return jsonResponse({ object: 'list', data: ids.map(function (id) { return { id: id, object: 'model' }; }) });
    }).catch(function (err) {
      return jsonResponse({ error: { message: String(err && err.message || err) } }, 401);
    });
  }

  // 包装 window.fetch：只处理 api.deepseek.com 域
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var cfg = getConfig();
    var method = (init && init.method) || (typeof input !== 'string' && input && input.method) || 'GET';

    if (url.indexOf(OFFICIAL_HOST) === 0) {
      if (!cfg.enabled) {
        // 官方模式下若指定了模型，仍支持模型切换
        if (url.indexOf('/anthropic/v1/messages') !== -1 && method === 'POST' && cfg.model) {
          return forwardMessages(init || {}, cfg);
        }
        return origFetch(input, init);
      }
      if (url.indexOf('/models') !== -1 && method === 'GET') {
        return handleValidation();
      }
      if (url.indexOf('/files') !== -1) {
        if (method === 'POST') return handleLocalFileUpload(init || {});
        if (method === 'DELETE') {
          var fid = url.split('/files/')[1] || '';
          return deleteLocalFile(fid).then(function () { return jsonResponse({ id: fid, deleted: true }); });
        }
      }
      if (url.indexOf('/anthropic/v1/messages') !== -1 && method === 'POST') {
        return forwardMessages(init || {}, cfg);
      }
    }
    return origFetch(input, init);
  };

  // 运行记录（供 Codex 风格右侧检查器面板展示）
  window.SkyRunLog = window.SkyRunLog || [];
  function pushRun(entry) {
    window.SkyRunLog.unshift(entry);
    if (window.SkyRunLog.length > 30) window.SkyRunLog.length = 30;
    try { window.dispatchEvent(new CustomEvent('sky-run-log')); } catch (e) {}
  }

  var origForwardMessages = forwardMessages;
  forwardMessages = function (init, cfg) {
    var startedAt = performance.now();
    var model = cfg.enabled ? (cfg.model || 'unknown') : (cfg.model || '');
    try {
      var b = JSON.parse((init && typeof init.body === 'string') ? init.body : '{}');
      if (!model) model = b.model || 'default';
    } catch (e) {}
    var entry = {
      time: Date.now(),
      model: model,
      mode: cfg.enabled ? 'custom' : 'official',
      status: 'running',
      ms: null,
    };
    pushRun(entry);
    return origForwardMessages(init, cfg).then(function (res) {
      entry.status = res.status;
      entry.ms = Math.round(performance.now() - startedAt);
      try { window.dispatchEvent(new CustomEvent('sky-run-log')); } catch (e) {}
      return res;
    }, function (err) {
      entry.status = (err && err.name === 'AbortError') ? 'aborted' : 'error';
      entry.error = String(err && err.message || err);
      entry.ms = Math.round(performance.now() - startedAt);
      try { window.dispatchEvent(new CustomEvent('sky-run-log')); } catch (e) {}
      throw err;
    });
  };

  window.SkyAPI = {
    getConfig: getConfig,
    saveConfig: saveConfig,
    switchProfile: switchProfile,
    upsertProfile: upsertProfile,
    deleteProfile: deleteProfile,
    guessProfileName: guessProfileName,
    fetchModels: function (partialCfg) {
      return fetchModelsFor(Object.assign({}, getConfig(), partialCfg || {}));
    },
    testConnection: function (partialCfg) {
      var cfg = Object.assign({}, getConfig(), partialCfg || {});
      var t0 = performance.now();
      return fetchModelsFor(cfg).then(function (ids) {
        return { ok: true, ms: Math.round(performance.now() - t0), models: ids };
      });
    },
  };
})();
