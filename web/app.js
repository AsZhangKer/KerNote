(function () {
  'use strict';

  // ============ 基础工具 ============
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  let idSeq = 0;
  function newId(prefix) {
    idSeq++;
    return (prefix || 'b') + Date.now().toString(36) + '_' + idSeq.toString(36) + Math.floor(Math.random() * 1296).toString(36);
  }

  // ============ DOM 引用 ============
  const viewport = $('#viewport');
  const world = $('#world');
  const guides = $('#guides');
  const marquee = $('#marquee');
  const propsPanel = $('#props');
  const overlay = $('#overlay');
  const ctxMenu = $('#ctx-menu');
  const toastEl = $('#toast');
  const statusCoords = $('#status-coords');
  const statusSel = $('#status-sel');
  const zoomLabel = $('#zoom-label');
  const docTitle = $('#doc-title');
  const docTitleText = $('#doc-title-text');
  const docTitleWrap = $('#doc-title-wrap');
  let suppressTitleClick = false;
  function syncTitleUI() {
    docTitle.value = state.doc.title;
    if (docTitleText) docTitleText.textContent = state.doc.title;
  }
  const emptyHint = $('#empty-hint');
  const fileImage = $('#file-image');
  const fileVideo = $('#file-video');

  const handlesLayer = document.createElement('div');
  handlesLayer.id = 'handles';
  handlesLayer.style.position = 'absolute';
  handlesLayer.style.left = '0';
  handlesLayer.style.top = '0';
  handlesLayer.style.zIndex = '2147483000';

  // 块标题独立层：不属于块，永远盖在所有块和最上层之上
  const nameLayer = document.createElement('div');
  nameLayer.id = 'block-names';
  const nameEls = new Map();

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const connLayer = document.createElementNS(SVG_NS, 'svg');
  connLayer.id = 'conn-layer';
  connLayer.setAttribute('width', '1');
  connLayer.setAttribute('height', '1');
  const connHandles = document.createElement('div');
  connHandles.id = 'conn-handles';

  const GRID = 24;
  const LANGS = ['text'].concat(window.MD.LANGS || []);
  const TYPE_LABEL = { text: '文本', markdown: 'Markdown', code: '代码', image: '图片', video: '视频', table: '表格', rich: '混排' };
  const MD_TEMPLATE = '## 标题\n\n支持 **粗体**、*斜体*、`行内代码` 与 [链接](https://example.com)。\n\n- 列表项一\n- 列表项二\n\n| 列名 | 列名 |\n| --- | --- |\n| 内容 | 内容 |\n\n```js\nconsole.log("hello");\n```\n';

  // 可配置快捷键
  const ACTION_DEFS = [
    { key: 'undo', label: '撤销', def: 'Ctrl+Z' },
    { key: 'redo', label: '重做', def: 'Ctrl+Shift+Z' },
    { key: 'copy', label: '复制', def: 'Ctrl+C' },
    { key: 'cut', label: '剪切', def: 'Ctrl+X' },
    { key: 'paste', label: '粘贴', def: 'Ctrl+V' },
    { key: 'duplicate', label: '复制副本', def: 'Ctrl+D' },
    { key: 'selectAll', label: '全选', def: 'Ctrl+A' },
    { key: 'delete', label: '删除选中块', def: 'Delete' },
    { key: 'zoomIn', label: '放大', def: 'Ctrl+Shift+=' },
    { key: 'zoomOut', label: '缩小', def: 'Ctrl+-' },
    { key: 'zoomReset', label: '缩放重置为 100%', def: 'Ctrl+0' },
    { key: 'fitAll', label: '缩放到全部内容', def: 'Shift+1' },
    { key: 'fitSelection', label: '缩放到选中内容', def: 'Shift+2' },
    { key: 'toggleMd', label: '切换 Markdown 源码与渲染', def: 'Ctrl+/' },
    { key: 'save', label: '导出（.knf）', def: 'Ctrl+S' },
    { key: 'origin', label: '定位回原点 (0,0)', def: 'Ctrl+=' },
    { key: 'goto', label: '跳转到坐标', def: 'Ctrl+J' },
  ];
  function defaultShortcuts() {
    const m = {};
    for (const a of ACTION_DEFS) m[a.key] = a.def;
    return m;
  }

  function defaultSettings() {
    return {
      fonts: {
        body: { zh: '', en: '' },
        title: { zh: '', en: '' },
        code: { zh: '', en: '' },
      },
      sizes: { body: 15, title: 21, code: 13 },
      lineHeight: 1.6,
      grid: true,
      snapGrid: false,
      closePrompt: true,
      autoStart: false,
      listSort: 'layerAsc',
      listGroup: 'none',
      showFilter: 'all',
      shortcuts: defaultShortcuts(),
      rightbarOpen: false,
      theme: { mode: 'auto', accent: '', typeColors: {} },
    };
  }

  // ============ 状态 ============
  const state = {
    doc: {
      version: 1,
      title: '未命名画布',
      settings: defaultSettings(),
      blocks: [],
      assets: {},
      connectors: [],
      tags: [],
    },
    view: { x: 0, y: 0, scale: 1 },
    docPath: '',
    selection: new Set(),
    editing: null,
    clipboard: null,
    undo: [],
    redo: [],
    spaceHeld: false,
    lastPointerWorld: { x: 0, y: 0 },
    selectedConnector: null,
    connectMode: false,
    connectFrom: null,
  };

  const blockEls = new Map();
  let lastCellRC = null;
  let overlayOpen = false;
  let saveTimer = 0;
  let toastTimer = 0;
  let lastNudge = 0;

  function blockById(id) {
    return state.doc.blocks.find((b) => b.id === id);
  }
  function selectedBlocks() {
    return state.doc.blocks.filter((b) => state.selection.has(b.id));
  }
  function nextZ() {
    let m = 0;
    for (const b of state.doc.blocks) m = Math.max(m, b.z || 0);
    return m + 1;
  }

  // ============ IPC（与 Rust 外壳通信） ============
  let ipcSeq = 1;
  const ipcPending = new Map();
  window.__ipcResolve = function (id, ok, data) {
    const p = ipcPending.get(id);
    if (!p) return;
    ipcPending.delete(id);
    if (ok) p.resolve(data);
    else p.reject(new Error(data || '操作失败'));
  };
  function ipc(op, payload) {
    return new Promise((resolve, reject) => {
      if (!window.ipc) { reject(new Error('no-ipc')); return; }
      const id = ipcSeq++;
      ipcPending.set(id, { resolve, reject });
      try {
        window.ipc.postMessage(id + '|' + op + '|' + (payload == null ? '' : payload));
      } catch (e) {
        ipcPending.delete(id);
        reject(e);
      }
    });
  }

  const SAVE_DEBOUNCE = 700;
  function scheduleSave() {
    state.fileDirty = true;
    if (!window.ipc) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveNow();
    }, SAVE_DEBOUNCE);
  }
  function saveNow() {
    if (!window.ipc) return;
    clearTimeout(saveTimer);
    state.doc.view = { x: state.view.x, y: state.view.y, scale: state.view.scale };
    try {
      ipc('save', JSON.stringify(state.doc)).catch(() => {});
    } catch (e) { /* 忽略 */ }
    renderBlockList();
  }

  // ============ 历史记录 ============
  function snapshot() {
    return JSON.stringify({ title: state.doc.title, blocks: state.doc.blocks, settings: state.doc.settings, connectors: state.doc.connectors || [], tags: state.doc.tags || [] });
  }
  function pushUndo(snap) {
    state.undo.push(snap);
    if (state.undo.length > 100) state.undo.shift();
    state.redo.length = 0;
    updateHistoryButtons();
  }
  function restoreSnap(str) {
    const data = JSON.parse(str);
    state.doc.title = data.title;
    state.doc.blocks = data.blocks;
    state.doc.settings = data.settings;
    state.doc.connectors = data.connectors || [];
    state.doc.tags = Array.isArray(data.tags) ? data.tags : [];
    state.selection = new Set();
    state.selectedConnector = null;
    state.editing = null;
    syncTitleUI();
    applySettings();
    fullRender();
    updateSelectionUI();
    updateProps();
    updateStatus();
    scheduleSave();
  }
  function undo() {
    if (!state.undo.length) return;
    state.redo.push(snapshot());
    restoreSnap(state.undo.pop());
    updateHistoryButtons();
  }
  function redo() {
    if (!state.redo.length) return;
    state.undo.push(snapshot());
    restoreSnap(state.redo.pop());
    updateHistoryButtons();
  }
  function updateHistoryButtons() {
    const u = $('#btn-undo'), r = $('#btn-redo');
    if (u) u.disabled = state.undo.length === 0;
    if (r) r.disabled = state.redo.length === 0;
  }

  // ============ 设置应用 ============
  function fontStack(en, zh, fallback) {
    const parts = [];
    if (en && String(en).trim() && en !== '系统默认') parts.push('"' + String(en).trim() + '"');
    if (zh && String(zh).trim() && zh !== '系统默认') parts.push('"' + String(zh).trim() + '"');
    parts.push(fallback);
    return parts.join(', ');
  }
  function mergeSettings(saved) {
    const d = defaultSettings();
    if (!saved || typeof saved !== 'object') return d;
    try {
      if (saved.fonts) {
        for (const k of ['body', 'title', 'code']) {
          if (saved.fonts[k]) d.fonts[k] = { zh: saved.fonts[k].zh || '', en: saved.fonts[k].en || '' };
        }
      }
      if (saved.sizes) {
        for (const k of ['body', 'title', 'code']) {
          if (typeof saved.sizes[k] === 'number' && saved.sizes[k] > 0) d.sizes[k] = saved.sizes[k];
        }
      }
      if (typeof saved.lineHeight === 'number') d.lineHeight = saved.lineHeight;
      if (typeof saved.grid === 'boolean') d.grid = saved.grid;
      if (typeof saved.snapGrid === 'boolean') d.snapGrid = saved.snapGrid;
      if (typeof saved.closePrompt === 'boolean') d.closePrompt = saved.closePrompt;
      if (typeof saved.autoStart === 'boolean') d.autoStart = saved.autoStart;
      if (['layerAsc', 'layerDesc', 'alphaAsc', 'alphaDesc'].includes(saved.listSort)) d.listSort = saved.listSort;
      if (['none', 'type', 'customTitle', 'tag'].includes(saved.listGroup)) d.listGroup = saved.listGroup;
      if (saved.showFilter === 'all') d.showFilter = 'all';
      else if (Array.isArray(saved.showFilter)) d.showFilter = saved.showFilter.filter((t) => typeof t === 'string');
      if (typeof saved.rightbarOpen === 'boolean') d.rightbarOpen = saved.rightbarOpen;
      if (saved.theme && typeof saved.theme === 'object') {
        if (['auto', 'light', 'dark'].includes(saved.theme.mode)) d.theme.mode = saved.theme.mode;
        if (typeof saved.theme.accent === 'string') d.theme.accent = saved.theme.accent;
        if (saved.theme.typeColors && typeof saved.theme.typeColors === 'object') d.theme.typeColors = Object.assign({}, saved.theme.typeColors);
      }
      if (saved.shortcuts && typeof saved.shortcuts === 'object') {
        const seen = new Set();
        for (const a of ACTION_DEFS) {
          let v = typeof saved.shortcuts[a.key] === 'string' ? saved.shortcuts[a.key].trim() : '';
          if (!v || seen.has(v)) v = d.shortcuts[a.key];
          if (seen.has(v)) v = '';
          if (v) seen.add(v);
          d.shortcuts[a.key] = v;
        }
      }
    } catch (e) { /* 忽略损坏的设置 */ }
    return d;
  }
  function applySettings() {
    const s = state.doc.settings;
    const root = document.documentElement.style;
    root.setProperty('--font-body', fontStack(s.fonts.body.en, s.fonts.body.zh, 'system-ui, sans-serif'));
    root.setProperty('--font-title', fontStack(s.fonts.title.en, s.fonts.title.zh, 'system-ui, sans-serif'));
    root.setProperty('--font-code', fontStack(s.fonts.code.en, s.fonts.code.zh, 'ui-monospace, monospace'));
    root.setProperty('--fs-body', s.sizes.body + 'px');
    root.setProperty('--fs-title', s.sizes.title + 'px');
    root.setProperty('--fs-code', s.sizes.code + 'px');
    root.setProperty('--lh', String(s.lineHeight));
    updateGrid();
    applyRightbar();
    applyTheme();
  }

  // ============ 主题 / 外观 ============
  function rgbToHsl(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return { h: h * 360, s, l };
  }
  function hslToHex(h, s, l) {
    h = (((h % 360) + 360) % 360) / 360;
    const hue2rgb = (p, q, t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    let r, g, b;
    if (s === 0) { r = g = b = l; }
    else {
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      r = hue2rgb(p, q, h + 1 / 3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1 / 3);
    }
    const to = (v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
    return '#' + to(r) + to(g) + to(b);
  }
  function hexToHsl(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return rgbToHsl(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }
  function isDarkColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return false;
    const n = parseInt(m[1], 16);
    const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum < 0.5;
  }
  function accentPalette(hex, dark) {
    const hsl = hexToHsl(hex);
    if (!hsl) return null;
    const h = hsl.h;
    const s = clamp(hsl.s, 0.18, 0.72);
    if (dark) {
      return {
        primary: hslToHex(h, s * 0.85, 0.76),
        onPrimary: hslToHex(h, s, 0.14),
        container: hslToHex(h, s * 0.5, 0.30),
        onContainer: hslToHex(h, s * 0.45, 0.90),
      };
    }
    return {
      primary: hslToHex(h, s * 0.9, 0.40),
      onPrimary: '#FFFFFF',
      container: hslToHex(h, clamp(s * 0.55, 0.15, 0.5), 0.88),
      onContainer: hslToHex(h, clamp(s * 0.6, 0.2, 0.6), 0.18),
    };
  }
  function effectiveDark() {
    const mode = (state.doc.settings.theme && state.doc.settings.theme.mode) || 'auto';
    if (mode === 'dark') return true;
    if (mode === 'light') return false;
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function applyTheme() {
    if (!state.doc.settings.theme) state.doc.settings.theme = { mode: 'auto', accent: '', typeColors: {} };
    const t = state.doc.settings.theme;
    if (!t.typeColors) t.typeColors = {};
    const root = document.documentElement;
    if (!t.mode || t.mode === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', t.mode);
    const pal = t.accent ? accentPalette(t.accent, effectiveDark()) : null;
    if (pal) {
      root.style.setProperty('--primary', pal.primary);
      root.style.setProperty('--on-primary', pal.onPrimary);
      root.style.setProperty('--primary-container', pal.container);
      root.style.setProperty('--on-primary-container', pal.onContainer);
    } else {
      root.style.removeProperty('--primary');
      root.style.removeProperty('--on-primary');
      root.style.removeProperty('--primary-container');
      root.style.removeProperty('--on-primary-container');
    }
    applyTypeColors();
  }
  function applyTypeColors() {
    for (const [id, el] of blockEls) {
      const b = blockById(id);
      if (b) applyBlockBg(el, b);
    }
  }
  function applyBlockBg(el, b) {
    const tc = (state.doc.settings.theme && state.doc.settings.theme.typeColors) || {};
    const c = tc[b.type] || '';
    if (c) {
      el.style.background = c;
      const dark = isDarkColor(c);
      el.style.setProperty('--on-surface', dark ? '#F2F2F2' : '#1B1B1B');
      el.style.setProperty('--on-surface-variant', dark ? '#C9C9C9' : '#4F4F4F');
      el.style.setProperty('--line', dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.10)');
    } else {
      el.style.background = '';
      el.style.removeProperty('--on-surface');
      el.style.removeProperty('--on-surface-variant');
      el.style.removeProperty('--line');
    }
  }
  function defaultBlockBgColor() {
    return effectiveDark() ? '#1E1E1E' : '#FFFFFF';
  }
  function applyRightbar() {
    const open = !!state.doc.settings.rightbarOpen;
    const app = document.getElementById('app');
    if (app) app.classList.toggle('right-collapsed', !open);
    const btn = document.getElementById('btn-panel');
    if (btn) btn.classList.toggle('active', open);
  }

  // ============ 视图与坐标 ============
  function viewportRect() {
    return viewport.getBoundingClientRect();
  }
  function screenToWorld(cx, cy) {
    const r = viewportRect();
    return {
      x: (cx - r.left - state.view.x) / state.view.scale,
      y: (cy - r.top - state.view.y) / state.view.scale,
    };
  }
  function applyView() {
    const v = state.view;
    world.style.transform = 'translate(' + v.x + 'px,' + v.y + 'px) scale(' + v.scale + ')';
    world.style.setProperty('--inv', String(1 / v.scale));
    zoomLabel.textContent = Math.round(v.scale * 100) + '%';
    updateGrid();
    updateHandles();
  }
  function updateGrid() {
    const s = state.doc.settings;
    if (!s.grid) { viewport.style.backgroundImage = 'none'; return; }
    const step = GRID * state.view.scale;
    if (step < 9) { viewport.style.backgroundImage = 'none'; return; }
    viewport.style.backgroundImage = 'radial-gradient(circle, var(--grid-dot) 1px, transparent 1.2px)';
    viewport.style.backgroundSize = step + 'px ' + step + 'px';
    viewport.style.backgroundPosition = state.view.x + 'px ' + state.view.y + 'px';
  }
  function zoomAt(cx, cy, factor) {
    cancelViewAnim();
    const r = viewportRect();
    const px = cx - r.left;
    const py = cy - r.top;
    const v = state.view;
    const ns = clamp(v.scale * factor, 0.1, 4);
    const k = ns / v.scale;
    v.x = px - (px - v.x) * k;
    v.y = py - (py - v.y) * k;
    v.scale = ns;
    applyView();
    scheduleSave();
  }
  function resetZoom() {
    const r = viewportRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1 / state.view.scale);
  }
  function gotoWorld(x, y) {
    const r = viewportRect();
    state.view.x = r.width / 2 - x * state.view.scale;
    state.view.y = r.height / 2 - y * state.view.scale;
    applyView();
    scheduleSave();
  }
  function gotoOrigin() {
    gotoWorld(0, 0);
    showToast('已回到原点 (0, 0)');
  }
  let viewAnim = null;
  function cancelViewAnim() {
    if (viewAnim) {
      cancelAnimationFrame(viewAnim);
      viewAnim = null;
    }
  }
  // 右侧栏定位：先慢、再快、再慢的平移动画（ease-in-out cubic）
  function animateGotoWorld(x, y, ms) {
    cancelViewAnim();
    const r = viewportRect();
    const tx = r.width / 2 - x * state.view.scale;
    const ty = r.height / 2 - y * state.view.scale;
    const sx = state.view.x, sy = state.view.y;
    const dur = ms || 420;
    const t0 = performance.now();
    function step(now) {
      const t = clamp((now - t0) / dur, 0, 1);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      state.view.x = sx + (tx - sx) * e;
      state.view.y = sy + (ty - sy) * e;
      applyView();
      if (t < 1) {
        viewAnim = requestAnimationFrame(step);
      } else {
        viewAnim = null;
        scheduleSave();
      }
    }
    viewAnim = requestAnimationFrame(step);
  }
  function openGotoDialog() {
    const r = viewportRect();
    const c = screenToWorld(r.left + r.width / 2, r.top + r.height / 2);
    let html = '<div class="dialog" role="dialog" aria-label="跳转到坐标"><h2>跳转到坐标</h2><p class="dialog-sub">输入画布坐标，视图会以该点为中心。</p>';
    html += '<div class="field-row"><label class="field">X<input id="goto-x" type="number" value="' + Math.round(c.x) + '"></label><label class="field">Y<input id="goto-y" type="number" value="' + Math.round(c.y) + '"></label></div>';
    html += '<div class="dialog-actions"><button class="btn tonal" id="goto-cancel">取消</button><button class="btn" id="goto-go">跳转</button></div></div>';
    openOverlay(html);
    const go = () => {
      const x = parseFloat($('#goto-x').value);
      const y = parseFloat($('#goto-y').value);
      if (!isFinite(x) || !isFinite(y)) { showToast('请输入数字坐标'); return; }
      gotoWorld(x, y);
      closeOverlay();
      showToast('已跳转到 (' + Math.round(x) + ', ' + Math.round(y) + ')');
    };
    $('#goto-cancel').addEventListener('click', closeOverlay);
    $('#goto-go').addEventListener('click', go);
    $$('input', overlay).forEach((inp) => inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); go(); }
    }));
    requestAnimationFrame(() => {
      const el = $('#goto-x');
      if (el) { el.focus(); el.select(); }
    });
  }
  function boundsOf(blocks) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const b of blocks) {
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }
    return { minX, minY, maxX, maxY };
  }
  function fitBounds(bounds, padding) {
    const r = viewportRect();
    const w = Math.max(bounds.maxX - bounds.minX, 1);
    const h = Math.max(bounds.maxY - bounds.minY, 1);
    const pad = padding == null ? 64 : padding;
    const scale = clamp(Math.min((r.width - pad * 2) / w, (r.height - pad * 2) / h), 0.1, 1.25);
    state.view.scale = scale;
    state.view.x = (r.width - w * scale) / 2 - bounds.minX * scale;
    state.view.y = (r.height - h * scale) / 2 - bounds.minY * scale;
    applyView();
    scheduleSave();
  }
  function fitAll() {
    if (!state.doc.blocks.length) { state.view = { x: viewportRect().width / 2, y: viewportRect().height / 2, scale: 1 }; applyView(); return; }
    fitBounds(boundsOf(state.doc.blocks));
  }
  function fitSelection() {
    const bs = selectedBlocks();
    if (bs.length) fitBounds(boundsOf(bs), 110);
    else fitAll();
  }

  // ============ 提示 ============
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2000);
  }

  // ============ 内容块 DOM ============
  function syncBox(b) {
    const el = blockEls.get(b.id);
    if (!el) return;
    el.style.left = b.x + 'px';
    el.style.top = b.y + 'px';
    el.style.width = b.w + 'px';
    el.style.height = b.h + 'px';
    el.style.zIndex = String(b.z || 1);
    el.style.display = blockTypeVisible(b.type) ? '' : 'none';
    syncNameLabel(b);
    if (connLayer.parentNode) renderConnectors();
  }

  // 独立层上的块标题：跟随块位置，始终显示在最上方
  function syncNameLabel(b) {
    let lab = nameEls.get(b.id);
    if (!b.name) {
      if (lab) { lab.remove(); nameEls.delete(b.id); }
      return;
    }
    if (!lab) {
      lab = document.createElement('div');
      lab.className = 'block-name';
      nameLayer.appendChild(lab);
      nameEls.set(b.id, lab);
    }
    lab.textContent = b.name;
    lab.style.left = b.x + 'px';
    lab.style.top = (b.y - 22) + 'px';
    lab.style.display = blockTypeVisible(b.type) ? '' : 'none';
  }

  // ============ 显示过滤（空白处右键 → 显示） ============
  const SHOW_TYPES = [['text', '文本块'], ['markdown', 'Markdown块'], ['code', '代码块'], ['video', '视频'], ['image', '图片'], ['table', '表格']];
  function blockTypeVisible(type) {
    const f = state.doc.settings && state.doc.settings.showFilter;
    if (!Array.isArray(f)) return true;
    return f.includes(type);
  }
  function refVisible(ref) {
    const gs = state.doc.blocks.filter((b) => b.groupId === ref);
    if (gs.length) return gs.some((b) => blockTypeVisible(b.type));
    const b = blockById(ref);
    return b ? blockTypeVisible(b.type) : false;
  }
  function applyVisibilityFilter() {
    for (const [id, el] of blockEls) {
      const b = blockById(id);
      el.style.display = b && !blockTypeVisible(b.type) ? 'none' : '';
    }
    for (const [id, lab] of nameEls) {
      const b = blockById(id);
      lab.style.display = b && !blockTypeVisible(b.type) ? 'none' : '';
    }
    renderConnectors();
  }
  function currentShowFilter() {
    const f = state.doc.settings.showFilter;
    return Array.isArray(f) ? f.slice() : 'all';
  }
  function setShowFilter(v) {
    state.doc.settings.showFilter = v;
    scheduleSave();
    applyVisibilityFilter();
  }
  function toggleShowType(t) {
    const cur = currentShowFilter();
    if (cur === 'all') { setShowFilter([t]); return; }
    let arr = cur.slice();
    if (arr.includes(t)) arr = arr.filter((x) => x !== t);
    else arr.push(t);
    if (!arr.length) { setShowFilter('all'); return; }
    if (SHOW_TYPES.every(([k]) => arr.includes(k))) { setShowFilter('all'); return; }
    setShowFilter(arr);
  }

  function createBlockEl(b) {
    const el = document.createElement('div');
    el.className = 'block block-' + b.type;
    el.dataset.id = b.id;
    world.appendChild(el);
    blockEls.set(b.id, el);
    bindBlockEvents(el);
    syncBox(b);
    renderBlock(b);
    return el;
  }

  function renderBlock(b) {
    renderBlockBody(b);
    const el = blockEls.get(b.id);
    if (!el) return;
    applyBlockBg(el, b);
    syncNameLabel(b);
  }

  function renderBlockBody(b) {
    const el = blockEls.get(b.id);
    if (!el) return;
    el.className = 'block block-' + b.type + (state.selection.has(b.id) ? ' selected' : '');
    syncBox(b);
    const editing = state.editing === b.id;

    if (b.type === 'text') {
      if (editing) {
        el.innerHTML = '<div class="blk-body"><textarea class="block-editor" spellcheck="false"></textarea></div>';
        const ta = $('textarea', el);
        ta.value = b.text || '';
        ta.addEventListener('input', () => { b.text = ta.value; scheduleSave(); });
        ta.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); exitEditing(); }
        });
        requestAnimationFrame(() => {
          ta.focus();
          const n = ta.value.length;
          ta.setSelectionRange(n, n);
        });
      } else {
        el.innerHTML = '<div class="blk-body"><div class="text-display"></div></div>';
        $('.text-display', el).textContent = b.text || '';
      }
      return;
    }

    if (b.type === 'markdown') {
      const mode = b.mode || 'render';
      if (editing) {
        el.innerHTML = '<div class="blk-body"><div class="md-source"><pre class="md-hl" aria-hidden="true"></pre><textarea class="block-editor md-textarea" spellcheck="false"></textarea></div></div>';
        const ta = $('textarea', el);
        const pre = $('.md-hl', el);
        ta.value = b.md || '';
        const syncHl = () => { pre.innerHTML = window.MD.highlightMdSource(ta.value) + '\n'; };
        syncHl();
        ta.addEventListener('input', () => { b.md = ta.value; syncHl(); scheduleSave(); });
        ta.addEventListener('scroll', () => { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; });
        ta.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); exitEditing(); }
          if (e.key === 'Tab') { e.preventDefault(); insertTab(ta); b.md = ta.value; syncHl(); scheduleSave(); }
        });
        requestAnimationFrame(() => {
          ta.focus();
          const n = ta.value.length;
          ta.setSelectionRange(n, n);
          ta.scrollTop = ta.scrollHeight;
          syncHl();
        });
      } else if (mode === 'source') {
        el.innerHTML = '<div class="blk-body"><div class="md-source-view"></div><button class="block-chip" data-no-drag title="切换到渲染视图">渲染</button></div>';
        $('.md-source-view', el).innerHTML = window.MD.highlightMdSource(b.md || '') + '\n';
      } else {
        el.innerHTML = '<div class="blk-body"><div class="md-render"></div><button class="block-chip" data-no-drag title="切换到源码视图">源码</button></div>';
        const host = $('.md-render', el);
        if (b.md && b.md.trim()) host.innerHTML = window.MD.render(b.md);
        else host.innerHTML = '<p class="md-empty">双击编辑 Markdown</p>';
      }
      const chip = $('.block-chip', el);
      if (chip) {
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.editing === b.id) exitEditing();
          b.mode = (b.mode || 'render') === 'render' ? 'source' : 'render';
          renderBlock(b);
          updateProps();
          scheduleSave();
        });
      }
      return;
    }

    if (b.type === 'code') {
      if (editing) {
        el.innerHTML = '<div class="blk-body"><textarea class="block-editor code-editor" spellcheck="false"></textarea></div>';
        const ta = $('textarea', el);
        ta.value = b.code || '';
        ta.addEventListener('input', () => { b.code = ta.value; scheduleSave(); });
        ta.addEventListener('keydown', (e) => {
          if (e.key === 'Tab') { e.preventDefault(); insertTab(ta); b.code = ta.value; scheduleSave(); }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); exitEditing(); }
        });
        requestAnimationFrame(() => {
          ta.focus();
          const n = ta.value.length;
          ta.setSelectionRange(n, n);
        });
      } else {
        el.innerHTML = '<div class="blk-body"><pre class="code-display"><code></code></pre></div>';
        $('code', el).innerHTML = window.MD.highlightCode(b.code || '', b.lang || '');
      }
      return;
    }

    if (b.type === 'image') {
      const asset = b.assetId ? state.doc.assets[b.assetId] : null;
      if (asset && (asset.path || asset.data)) {
        el.innerHTML = '<div class="blk-body"><div class="media-wrap"><img class="block-img" draggable="false" alt=""></div></div>';
        const img = $('img', el);
        img.alt = b.alt || asset.name || '';
        img.src = assetSrc(asset);
      } else {
        el.innerHTML = '<div class="blk-body"><div class="blk-missing">图片资源缺失</div></div>';
      }
      return;
    }

    if (b.type === 'video') {
      const asset = b.assetId ? state.doc.assets[b.assetId] : null;
      if (asset && (asset.path || asset.data)) {
        el.innerHTML = '<div class="blk-body"><div class="video-wrap"></div></div>';
        mountVideo($('.video-wrap', el), assetSrc(asset));
      } else {
        el.innerHTML = '<div class="blk-body"><div class="blk-missing">视频资源缺失</div></div>';
      }
      return;
    }

    if (b.type === 'rich') {
      renderRichBlock(b, el, editing);
      return;
    }

    if (b.type === 'table') {
      const rows = b.rows || [];
      let html = '<div class="blk-body"><div class="table-wrap"><table class="block-table"><tbody>';
      for (let r = 0; r < rows.length; r++) {
        const isHead = b.header && r === 0;
        const tag = isHead ? 'th' : 'td';
        html += '<tr>';
        for (let c = 0; c < rows[r].length; c++) {
          const cs = b.cellSizes && b.cellSizes[r] && b.cellSizes[r][c];
          const st = cs ? ' style="font-size:' + cs + 'px"' : '';
          html += '<' + tag + ' data-r="' + r + '" data-c="' + c + '" contenteditable="' + (editing ? 'true' : 'false') + '"' + st + '>' + escHtml(rows[r][c]) + '</' + tag + '>';
        }
        html += '</tr>';
      }
      html += '</tbody></table></div></div>';
      el.innerHTML = html;
      return;
    }
  }

  // ============ 混排块 ============
  function renderRichBlock(b, el, editing) {
    if (!Array.isArray(b.items) || !b.items.length) {
      b.items = [{ id: newId('it'), type: 'text', text: '' }];
    }
    let html = '<div class="blk-body rich-body">';
    b.items.forEach((it, idx) => {
      html += '<div class="rich-item" data-idx="' + idx + '">';
      if (it.type === 'text') {
        if (editing) {
          html += '<div class="rich-text rich-edit" contenteditable="true" data-idx="' + idx + '" data-ph="输入文本…" spellcheck="false">' + escHtml(it.text || '') + '</div>';
        } else if (it.text) {
          html += '<div class="rich-text">' + escHtml(it.text) + '</div>';
        } else {
          html += '<div class="rich-text"><span class="rich-empty">空文本</span></div>';
        }
      } else if (it.type === 'markdown') {
        if (editing && it.mode === 'source') {
          html += '<textarea class="rich-md-input" data-idx="' + idx + '" spellcheck="false">' + escHtml(it.md || '') + '</textarea>';
        } else {
          const mdh = it.md && it.md.trim() ? window.MD.render(it.md) : '<span class="rich-empty">空 Markdown</span>';
          html += '<div class="md-render rich-md">' + mdh + '</div>';
        }
      } else if (it.type === 'code') {
        if (editing) {
          html += '<textarea class="rich-code-input" data-idx="' + idx + '" spellcheck="false">' + escHtml(it.code || '') + '</textarea>';
        } else {
          html += '<pre class="rich-code"><code>' + window.MD.highlightCode(it.code || '', it.lang || 'js') + '</code></pre>';
        }
      } else if (it.type === 'image' || it.type === 'video' || it.type === 'audio') {
        const asset = it.assetId ? state.doc.assets[it.assetId] : null;
        if (asset && (asset.path || asset.data)) {
          if (it.type === 'image') html += '<img class="rich-img" alt="" draggable="false">';
          else if (it.type === 'video') html += '<div class="video-wrap rich-video"></div>';
          else html += '<audio class="rich-audio" controls preload="metadata"></audio>';
        } else {
          html += '<div class="rich-missing">媒体资源缺失</div>';
        }
      }
      if (editing) {
        html += '<div class="rich-item-tools">';
        if (it.type === 'markdown') html += '<button class="rich-tool" data-rich-act="mdmode" data-idx="' + idx + '">' + (it.mode === 'source' ? '渲染' : '源码') + '</button>';
        html += '<button class="rich-tool" data-rich-act="up" data-idx="' + idx + '" title="上移">↑</button>' +
          '<button class="rich-tool" data-rich-act="down" data-idx="' + idx + '" title="下移">↓</button>' +
          '<button class="rich-tool danger" data-rich-act="del" data-idx="' + idx + '" title="删除">×</button></div>';
      }
      html += '</div>';
    });
    if (editing) {
      html += '<div class="rich-insert"><span class="rich-insert-label">插入</span>' +
        '<button class="chip-btn" data-rich-add="text">文本</button>' +
        '<button class="chip-btn" data-rich-add="markdown">Markdown</button>' +
        '<button class="chip-btn" data-rich-add="code">代码</button>' +
        '<button class="chip-btn" data-rich-add="image">图片</button>' +
        '<button class="chip-btn" data-rich-add="video">视频</button>' +
        '<button class="chip-btn" data-rich-add="audio">音频</button></div>';
    }
    html += '</div>';
    el.innerHTML = html;
    // 媒体 src 用属性设置（路径转 URL，避免拼进 HTML 字符串出转义问题）
    b.items.forEach((it, idx) => {
      if (it.type === 'image' || it.type === 'video' || it.type === 'audio') {
        const asset = it.assetId ? state.doc.assets[it.assetId] : null;
        if (!asset || !(asset.path || asset.data)) return;
        const src = assetSrc(asset);
        if (it.type === 'video') {
          const wrap = el.querySelector('.rich-item[data-idx="' + idx + '"] .rich-video');
          if (wrap) mountVideo(wrap, src);
        } else {
          const node = el.querySelector('.rich-item[data-idx="' + idx + '"] ' + (it.type === 'image' ? 'img' : 'audio'));
          if (node) node.setAttribute('src', src);
        }
      }
    });
  }

  function pickFile(accept) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = accept;
      inp.style.display = 'none';
      document.body.appendChild(inp);
      let done = false;
      const finish = (v) => { if (done) return; done = true; inp.remove(); resolve(v); };
      inp.addEventListener('change', () => {
        const f = inp.files && inp.files[0];
        if (!f) { finish(null); return; }
        readFileAsDataUrl(f).then((url) => finish({ url, name: f.name })).catch(() => finish(null));
      });
      inp.addEventListener('cancel', () => finish(null));
      inp.click();
    });
  }

  function onBlockClick(e) {
    const el = e.currentTarget;
    const b = blockById(el.dataset.id);
    if (!b || b.type !== 'rich') return;
    const addBtn = e.target.closest('[data-rich-add]');
    if (addBtn) {
      const type = addBtn.dataset.richAdd;
      const mk = (extra) => Object.assign({ id: newId('it'), type }, extra || {});
      if (type === 'text') { b.items.push(mk({ text: '' })); renderBlock(b); scheduleSave(); }
      else if (type === 'markdown') { b.items.push(mk({ md: '', mode: 'source' })); renderBlock(b); scheduleSave(); }
      else if (type === 'code') { b.items.push(mk({ code: '', lang: 'js' })); renderBlock(b); scheduleSave(); }
      else {
        ipc('dlgmedia', type).then((path) => {
          if (!path) return;
          const assetId = addAssetRecord(path, baseName(path));
          b.items.push(mk({ assetId }));
          renderBlock(b);
          scheduleSave();
          updateProps();
          renderBlockList();
        }).catch(() => {});
      }
      return;
    }
    const actBtn = e.target.closest('[data-rich-act]');
    if (actBtn) {
      const idx = +actBtn.dataset.idx;
      const act = actBtn.dataset.richAct;
      const it = b.items[idx];
      if (!it) return;
      const snap = snapshot();
      if (act === 'del') {
        b.items.splice(idx, 1);
        if (!b.items.length) b.items.push({ id: newId('it'), type: 'text', text: '' });
      } else if (act === 'up' && idx > 0) {
        const t = b.items[idx - 1]; b.items[idx - 1] = it; b.items[idx] = t;
      } else if (act === 'down' && idx < b.items.length - 1) {
        const t = b.items[idx + 1]; b.items[idx + 1] = it; b.items[idx] = t;
      } else if (act === 'mdmode') {
        it.mode = it.mode === 'source' ? 'render' : 'source';
      }
      pushUndo(snap);
      renderBlock(b);
      scheduleSave();
      renderBlockList();
    }
  }

  function insertTab(ta) {
    const start = ta.selectionStart, end = ta.selectionEnd;
    ta.value = ta.value.slice(0, start) + '  ' + ta.value.slice(end);
    ta.selectionStart = ta.selectionEnd = start + 2;
  }

  // ============ 编辑状态 ============
  function enterEditing(id) {
    if (state.editing === id) return;
    const before = snapshot();
    if (state.editing) {
      const prevId = state.editing;
      state.editing = null;
      const prev = blockById(prevId);
      if (prev) renderBlock(prev);
    }
    state.editing = id;
    const b = blockById(id);
    if (!b) return;
    renderBlock(b);
    updateHandles();
    pushUndo(before);
  }
  function exitEditing() {
    if (!state.editing) return;
    const id = state.editing;
    state.editing = null;
    const b = blockById(id);
    if (b) renderBlock(b);
    updateHandles();
    scheduleSave();
    saveNow();
  }

  // ============ 选择 ============
  function setSelection(ids) {
    if (state.selectedConnector) state.selectedConnector = null;
    state.selection = new Set(ids);
    updateSelectionUI();
    updateProps();
  }
  function updateSelectionUI() {
    for (const [id, el] of blockEls) {
      const b = blockById(id);
      // 组合块只显示整组的外包围框，成员不再各自描边
      el.classList.toggle('selected', state.selection.has(id) && !(b && b.groupId));
    }
    updateHandles();
    updateStatus();
    renderBlockList();
    renderConnectors();
  }

  // ============ 右侧块列表 ============
  const TYPE_ICON = { text: 'type', markdown: 'markdown', code: 'code', image: 'image', video: 'video', table: 'table', rich: 'rich' };
  function blockSnippet(b) {
    let s = '';
    if (b.type === 'text') s = b.text || '';
    else if (b.type === 'markdown') s = (b.md || '').replace(/[#>*`~\-|_[\]()]/g, ' ');
    else if (b.type === 'code') s = (b.lang || '') + ' ' + (b.code || '');
    else if (b.type === 'table') s = (b.rows && b.rows[0]) ? b.rows[0].join(' ') : '';
    else if (b.type === 'image' || b.type === 'video') {
      const a = b.assetId && state.doc.assets[b.assetId];
      s = (a && a.name) || b.alt || '';
    } else if (b.type === 'rich') {
      const firstText = (b.items || []).find((it) => it.type === 'text' && it.text && it.text.trim());
      s = firstText ? firstText.text : '混排 ' + (b.items || []).length + ' 项';
    }
    return s.replace(/\s+/g, ' ').trim();
  }
  function blockDisplayLabel(b) {
    if (b.name) return b.name;
    const sn = blockSnippet(b);
    return sn ? sn.slice(0, 30) : TYPE_LABEL[b.type] + '块';
  }
  const LIST_SORT_OPTIONS = [
    ['layerAsc', '层级关系(正)'],
    ['layerDesc', '层级关系(倒)'],
    ['alphaAsc', '字母/拼音(正)'],
    ['alphaDesc', '字母/拼音(倒)'],
  ];
  const LIST_GROUP_OPTIONS = [
    ['none', '不分组'],
    ['type', '类型'],
    ['customTitle', '自定义标题'],
    ['tag', '标签'],
  ];
  function renderBlockList() {
    const host = $('#block-items');
    if (!host) return;
    const cnt = $('#block-count');
    if (cnt) cnt.textContent = String(state.doc.blocks.length);
    if (!state.doc.blocks.length) {
      host.innerHTML = '<div class="block-empty">画布为空</div>';
      return;
    }
    const st = state.doc.settings || {};
    const sort = st.listSort || 'layerAsc';
    const group = st.listGroup || 'none';
    let arr = [...state.doc.blocks];
    const byLabel = (a, b) => blockDisplayLabel(a).localeCompare(blockDisplayLabel(b), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
    if (sort === 'layerAsc') arr.sort((a, b) => (b.z || 0) - (a.z || 0) || (a.y - b.y) || (a.x - b.x));
    else if (sort === 'layerDesc') arr.sort((a, b) => (a.z || 0) - (b.z || 0) || (a.y - b.y) || (a.x - b.x));
    else if (sort === 'alphaAsc') arr.sort(byLabel);
    else if (sort === 'alphaDesc') arr.sort((a, b) => byLabel(b, a));

    const itemHtml = (b) =>
      '<div class="blk-item' + (state.selection.has(b.id) ? ' active' : '') + '" data-id="' + escHtml(b.id) + '">' +
      window.ICONS.svg(TYPE_ICON[b.type] || 'type', 15) +
      '<span class="blk-label">' + escHtml(blockDisplayLabel(b)) + '</span>' +
      '<span class="blk-sub">' + TYPE_LABEL[b.type] + '</span></div>';

    let html = '';
    if (group === 'none') {
      html = arr.map(itemHtml).join('');
    } else {
      const groups = [];
      if (group === 'type') {
        const order = ['text', 'markdown', 'code', 'image', 'video', 'table', 'rich'];
        for (const t of order) {
          const list = arr.filter((b) => b.type === t);
          if (list.length) groups.push([TYPE_LABEL[t], list, '']);
        }
      } else if (group === 'tag') {
        const tags = Array.isArray(state.doc.tags) ? state.doc.tags : [];
        for (const t of tags) {
          const list = arr.filter((b) => Array.isArray(b.tags) && b.tags.includes(t.name));
          if (list.length) groups.push([t.name, list, t.color || '']);
        }
        const untagged = arr.filter((b) => !Array.isArray(b.tags) || !b.tags.some((n) => tags.some((t) => t.name === n)));
        if (untagged.length) groups.push(['无标签', untagged, '']);
      } else {
        const named = arr.filter((b) => b.name && String(b.name).trim());
        const unnamed = arr.filter((b) => !(b.name && String(b.name).trim()));
        if (named.length) groups.push(['有自定义标题', named, '']);
        if (unnamed.length) groups.push(['无自定义标题', unnamed, '']);
      }
      for (const [title, list, color] of groups) {
        html += '<div class="blist-group"><span class="bg-title">' +
          (color ? '<span class="tag-dot" style="background:' + escHtml(color) + '"></span>' : '') +
          escHtml(title) + '</span><span class="bg-count">' + list.length + '</span></div>';
        html += list.map(itemHtml).join('');
      }
    }
    host.innerHTML = html;
    $$('.blk-item', host).forEach((el) => {
      el.addEventListener('click', () => {
        const b = blockById(el.dataset.id);
        if (!b) return;
        if (state.editing) exitEditing();
        setSelection([b.id]);
        animateGotoWorld(b.x + b.w / 2, b.y + b.h / 2);
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const b = blockById(el.dataset.id);
        if (b) openItemMenu(b, e.clientX, e.clientY);
        else openListMenu(e.clientX, e.clientY);
      });
    });
  }

  // 右侧列表右键：排序方式 / 分组依据
  function openListMenu(x, y) {
    const st = state.doc.settings;
    const curSort = st.listSort || 'layerAsc';
    const curGroup = st.listGroup || 'none';
    const items = [
      {
        label: '排序方式',
        children: LIST_SORT_OPTIONS.map(([v, lab]) => ({
          label: lab + (v === curSort ? '  ✓' : ''),
          fn: () => { st.listSort = v; scheduleSave(); renderBlockList(); },
        })),
      },
      {
        label: '分组依据',
        children: LIST_GROUP_OPTIONS.map(([v, lab]) => ({
          label: lab + (v === curGroup ? '  ✓' : ''),
          fn: () => { st.listGroup = v; scheduleSave(); renderBlockList(); },
        })),
      },
    ];
    renderCtxMenu(x, y, items);
  }
  function updateStatus() {
    if (state.selection.size === 0) {
      statusSel.textContent = '未选择';
    } else if (state.selection.size === 1) {
      const b = blockById(Array.from(state.selection)[0]);
      statusSel.textContent = b ? TYPE_LABEL[b.type] + '块' : '已选 1 项';
    } else {
      statusSel.textContent = '已选 ' + state.selection.size + ' 项';
    }
    emptyHint.hidden = state.doc.blocks.length > 0;
  }

  // ============ 缩放手柄 ============
  const RESIZE_DIRS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  function updateGroupBoxes() {
    $$('.group-box', handlesLayer).forEach((n) => n.remove());
    const gids = new Set();
    for (const id of state.selection) {
      const b = blockById(id);
      if (b && b.groupId) gids.add(b.groupId);
    }
    for (const gid of gids) {
      const members = groupMembers(gid);
      if (!members.length) continue;
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (const m of members) {
        x1 = Math.min(x1, m.x); y1 = Math.min(y1, m.y);
        x2 = Math.max(x2, m.x + m.w); y2 = Math.max(y2, m.y + m.h);
      }
      const d = document.createElement('div');
      d.className = 'group-box';
      d.style.left = x1 + 'px';
      d.style.top = y1 + 'px';
      d.style.width = (x2 - x1) + 'px';
      d.style.height = (y2 - y1) + 'px';
      handlesLayer.appendChild(d);
    }
  }

  function updateHandles() {
    handlesLayer.innerHTML = '';
    updateGroupBoxes();
    if (state.selection.size !== 1 || state.editing) return;
    const b = selectedBlocks()[0];
    if (!b) return;
    for (const dir of RESIZE_DIRS) {
      let px, py;
      if (dir === 'n' || dir === 's') px = b.x + b.w / 2;
      else if (dir.includes('w')) px = b.x;
      else px = b.x + b.w;
      if (dir === 'e' || dir === 'w') py = b.y + b.h / 2;
      else if (dir.includes('n')) py = b.y;
      else py = b.y + b.h;
      const a = document.createElement('div');
      a.className = 'handle-anchor';
      a.style.left = px + 'px';
      a.style.top = py + 'px';
      const h = document.createElement('div');
      h.className = 'handle h-' + dir;
      h.addEventListener('pointerdown', (e) => startResize(e, dir));
      a.appendChild(h);
      handlesLayer.appendChild(a);
    }
  }

  function startResize(e, dir) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const b = selectedBlocks()[0];
    if (!b) return;
    const start = { mx: e.clientX, my: e.clientY, x: b.x, y: b.y, w: b.w, h: b.h };
    const snap = snapshot();
    const minW = 48, minH = 30;
    let moved = false;
    function move(ev) {
      const sc = state.view.scale;
      const dx = (ev.clientX - start.mx) / sc;
      const dy = (ev.clientY - start.my) / sc;
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) moved = true;
      let x = start.x, y = start.y, w = start.w, h = start.h;
      if (dir.includes('e')) w = start.w + dx;
      if (dir.includes('s')) h = start.h + dy;
      if (dir.includes('w')) { w = start.w - dx; x = start.x + dx; }
      if (dir.includes('n')) { h = start.h - dy; y = start.y + dy; }
      if (w < minW) { if (dir.includes('w')) x = start.x + start.w - minW; w = minW; }
      if (h < minH) { if (dir.includes('n')) y = start.y + start.h - minH; h = minH; }
      // 图片块：按住 Shift 才锁定宽高比，不按则自由拉伸
      if (b.type === 'image' && ev.shiftKey) {
        const ratio = start.w / start.h;
        if (dir === 'n' || dir === 's') {
          const nw = Math.max(minW, h * ratio);
          x = start.x + (start.w - nw) / 2;
          w = nw;
        } else {
          const nh = Math.max(minH, w / ratio);
          if (dir.includes('n')) y = start.y + start.h - nh;
          else if (!dir.includes('s')) y = start.y + (start.h - nh) / 2;
          h = nh;
        }
      }
      b.x = Math.round(x);
      b.y = Math.round(y);
      b.w = Math.round(w);
      b.h = Math.round(h);
      syncBox(b);
      updateHandles();
      scheduleConnectors();
      updatePropsValues();
    }
    function up() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) { pushUndo(snap); scheduleSave(); }
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // ============ 拖动与吸附 ============
  function showGuides(list) {
    guides.innerHTML = '';
    for (const g of list) {
      const d = document.createElement('div');
      d.className = 'guide ' + (g.axis === 'x' ? 'v' : 'h');
      if (g.axis === 'x') {
        const sx = g.pos * state.view.scale + state.view.x;
        d.style.left = sx + 'px';
      } else {
        const sy = g.pos * state.view.scale + state.view.y;
        d.style.top = sy + 'px';
      }
      guides.appendChild(d);
    }
  }
  function clearGuides() {
    guides.innerHTML = '';
  }

  function startMove(e, leadId) {
    const ids = Array.from(state.selection);
    if (!ids.length) return;
    const blocks = ids.map(blockById).filter(Boolean);
    const start = blocks.map((b) => ({ b, x: b.x, y: b.y }));
    const startMx = e.clientX, startMy = e.clientY;
    const snap = snapshot();
    let moved = false;
    const others = state.doc.blocks.filter((b) => !state.selection.has(b.id));
    function move(ev) {
      const rawDx = (ev.clientX - startMx) / state.view.scale;
      const rawDy = (ev.clientY - startMy) / state.view.scale;
      if (!moved && Math.abs(ev.clientX - startMx) < 3 && Math.abs(ev.clientY - startMy) < 3) return;
      moved = true;
      let bx = Infinity, by = Infinity, bx2 = -Infinity, by2 = -Infinity;
      for (const s of start) {
        bx = Math.min(bx, s.x);
        by = Math.min(by, s.y);
        bx2 = Math.max(bx2, s.x + s.b.w);
        by2 = Math.max(by2, s.y + s.b.h);
      }
      let adx = rawDx, ady = rawDy;
      const guidesOut = [];
      if (state.doc.settings.snapGrid) {
        adx = Math.round((bx + rawDx) / GRID) * GRID - bx;
        ady = Math.round((by + rawDy) / GRID) * GRID - by;
      } else {
        const snapPx = 6 / state.view.scale;
        const xCand = [bx + adx, bx + adx + (bx2 - bx) / 2, bx2 + adx];
        const yCand = [by + ady, by + ady + (by2 - by) / 2, by2 + ady];
        let bestX = null, bestY = null;
        for (const o of others) {
          const ex = [o.x, o.x + o.w / 2, o.x + o.w];
          for (const c of xCand) {
            for (const e2 of ex) {
              const d = e2 - c;
              if (Math.abs(d) <= snapPx && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, pos: e2 };
            }
          }
          const ey = [o.y, o.y + o.h / 2, o.y + o.h];
          for (const c of yCand) {
            for (const e2 of ey) {
              const d = e2 - c;
              if (Math.abs(d) <= snapPx && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, pos: e2 };
            }
          }
        }
        if (bestX) { adx += bestX.d; guidesOut.push({ axis: 'x', pos: bestX.pos }); }
        if (bestY) { ady += bestY.d; guidesOut.push({ axis: 'y', pos: bestY.pos }); }
      }
      for (const s of start) {
        s.b.x = Math.round(s.x + adx);
        s.b.y = Math.round(s.y + ady);
        const el = blockEls.get(s.b.id);
        if (el) { el.style.left = s.b.x + 'px'; el.style.top = s.b.y + 'px'; }
        syncNameLabel(s.b);
      }
      updateHandles();
      scheduleConnectors();
      showGuides(guidesOut);
      updatePropsValues();
    }
    function up() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      clearGuides();
      if (moved) {
        state.justDragged = true;
        setTimeout(() => { state.justDragged = false; }, 0);
        pushUndo(snap);
        scheduleSave();
      }
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // ============ 内容块事件 ============
  function bindBlockEvents(el) {
    el.addEventListener('pointerdown', onBlockPointerDown);
    el.addEventListener('dblclick', onBlockDblClick);
    el.addEventListener('contextmenu', onBlockContextMenu);
    el.addEventListener('input', onBlockInput);
    el.addEventListener('click', onBlockClick);
    el.addEventListener('keydown', onBlockKeyDown);
    el.addEventListener('focusin', (e) => {
      const cell = e.target && e.target.closest ? e.target.closest('td,th') : null;
      if (!cell || cell.dataset.r == null) return;
      lastCellRC = { blockId: el.dataset.id, r: +cell.dataset.r, c: +cell.dataset.c };
      const inp = document.getElementById('cell-size-input');
      const b = blockById(el.dataset.id);
      if (inp && b && b.type === 'table') {
        const s = b.cellSizes && b.cellSizes[+cell.dataset.r] ? (b.cellSizes[+cell.dataset.r][+cell.dataset.c] || 0) : 0;
        inp.value = s || '';
      }
    });
  }

  function onBlockPointerDown(e) {
    const el = e.currentTarget;
    const id = el.dataset.id;
    const b = blockById(id);
    if (!b) return;
    closeCtxMenu();
    if (state.connectMode) {
      if (e.button === 0) {
        e.preventDefault();
        e.stopPropagation();
        connectClick(b);
      }
      return;
    }
    if (e.button === 2) return;
    // 中键或 Ctrl+左键：交给画布做平移
    if (e.button === 1 || (e.button === 0 && (e.ctrlKey || e.metaKey))) return;

    if (e.target.closest('[data-no-drag]')) {
      e.stopPropagation();
      return;
    }

    // 正在编辑的块：让编辑器原生处理
    if (state.editing === id) {
      if ((b.type === 'text' || b.type === 'markdown' || b.type === 'code') && e.target.closest('textarea')) {
        return;
      }
      if (b.type === 'table' && e.target.closest('td,th')) {
        return;
      }
      if (b.type === 'rich' && e.target.closest('.rich-body')) {
        return;
      }
    }
    // 视频/混排块：自绘控制条（.vctl 带 data-no-drag）不吃拖动，其余画面区域可正常拖动选中的块
    if (e.button !== 0) return;

    if (state.editing && state.editing !== id) exitEditing();

    const groupIds = b.groupId ? groupMembers(b.groupId).map((m) => m.id) : [id];
    if (e.shiftKey) {
      if (state.selection.has(id)) {
        groupIds.forEach((x) => state.selection.delete(x));
        updateSelectionUI();
        updateProps();
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      groupIds.forEach((x) => state.selection.add(x));
      updateSelectionUI();
      updateProps();
    } else if (!state.selection.has(id)) {
      if (b.groupId) setSelection(groupIds);
      else setSelection([id]);
    } else {
      updateSelectionUI();
    }
    e.preventDefault();
    e.stopPropagation();
    startMove(e, id);
  }

  function onBlockDblClick(e) {
    const el = e.currentTarget;
    const id = el.dataset.id;
    const b = blockById(id);
    if (!b) return;
    if (e.target.closest('[data-no-drag]')) return;
    // 阻止冒泡到画布：重渲染会让 e.target 脱离文档，画布处理器会误判为双击空白
    e.stopPropagation();
    if (b.type === 'text' || b.type === 'markdown' || b.type === 'code' || b.type === 'table' || b.type === 'rich') {
      e.preventDefault();
      let cellInfo = null;
      if (b.type === 'table') {
        const cell = e.target.closest('td,th');
        if (cell) cellInfo = { r: +cell.dataset.r, c: +cell.dataset.c };
        else cellInfo = { r: 0, c: 0 };
      }
      setSelection([id]);
      enterEditing(id);
      if (cellInfo) {
        requestAnimationFrame(() => {
          const cell = el.querySelector('td[data-r="' + cellInfo.r + '"][data-c="' + cellInfo.c + '"]');
          if (cell) {
            cell.focus();
            placeCaretEnd(cell);
          }
        });
      }
    }
  }

  function placeCaretEnd(el) {
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (e) { /* 忽略 */ }
  }

  function onBlockContextMenu(e) {
    e.preventDefault();
    e.stopPropagation();
    const id = e.currentTarget.dataset.id;
    if (!state.selection.has(id)) {
      const b = blockById(id);
      if (b && b.groupId) setSelection(groupMembers(b.groupId).map((m) => m.id));
      else setSelection([id]);
    }
    showCtxMenu(e.clientX, e.clientY, 'block');
  }

  function onBlockInput(e) {
    const el = e.currentTarget;
    const b = blockById(el.dataset.id);
    if (!b) return;
    if (b.type === 'rich') {
      const t = e.target;
      const idx = +t.dataset.idx;
      const it = Array.isArray(b.items) ? b.items[idx] : null;
      if (!it) return;
      if (t.classList.contains('rich-text')) it.text = t.innerText;
      else if (t.classList.contains('rich-md-input')) it.md = t.value;
      else if (t.classList.contains('rich-code-input')) it.code = t.value;
      else return;
      scheduleSave();
      return;
    }
    if (b.type !== 'table') return;
    const cell = e.target.closest('td,th');
    if (!cell) return;
    const r = +cell.dataset.r, c = +cell.dataset.c;
    if (!b.rows[r]) return;
    b.rows[r][c] = cell.innerText.replace(/\n$/, '');
    scheduleSave();
  }

  function onBlockKeyDown(e) {
    if (e.key === 'Escape' && state.editing) {
      e.preventDefault();
      e.stopPropagation();
      exitEditing();
    }
  }

  // ============ 画布事件 ============
  function onViewportPointerDown(e) {
    if (e.target.closest && e.target.closest('#props')) return;
    if (state.connectMode) {
      if (e.button === 0) { setConnectMode(false); syncToolActive(); }
      return;
    }
    const overBlock = e.target.closest && e.target.closest('.block');
    closeCtxMenu();
    if (e.button === 1 || (e.button === 0 && (state.spaceHeld || e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      startPan(e);
      return;
    }
    if (overBlock) return;
    if (e.button !== 0) return;
    if (state.editing) exitEditing();
    // 点击空白处：把刚才的修改立即落盘（不用等防抖计时）
    saveNow();
    // 左侧已选中某个绘图工具：按住拖动拉出矩形来创建对应内容块
    if (CREATE_TOOLS[state.tool]) {
      const type = state.tool;
      const r0 = viewportRect();
      const sx0 = e.clientX, sy0 = e.clientY;
      let moved = false;
      let rect = null;
      function move(ev) {
        if (!moved && Math.hypot(ev.clientX - sx0, ev.clientY - sy0) < 6) return;
        moved = true;
        const x1 = Math.min(sx0, ev.clientX) - r0.left;
        const y1 = Math.min(sy0, ev.clientY) - r0.top;
        const x2 = Math.max(sx0, ev.clientX) - r0.left;
        const y2 = Math.max(sy0, ev.clientY) - r0.top;
        marquee.hidden = false;
        marquee.style.left = x1 + 'px';
        marquee.style.top = y1 + 'px';
        marquee.style.width = (x2 - x1) + 'px';
        marquee.style.height = (y2 - y1) + 'px';
        const w1 = screenToWorld(Math.min(sx0, ev.clientX), Math.min(sy0, ev.clientY));
        const w2 = screenToWorld(Math.max(sx0, ev.clientX), Math.max(sy0, ev.clientY));
        rect = { x: w1.x, y: w1.y, w: w2.x - w1.x, h: w2.y - w1.y };
      }
      function up() {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        marquee.hidden = true;
        marquee.style.width = '0';
        marquee.style.height = '0';
        if (moved && rect) {
          const def = CREATE_TOOLS[type];
          const ww = Math.max(80, Math.round(rect.w));
          const hh = Math.max(48, Math.round(rect.h));
          const b = makeBlock(type, Math.round(rect.x), Math.round(rect.y), ww || def[0], hh || def[1]);
          setTool('select');
          insertBlock(b);
        } else {
          setTool('select');
        }
      }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      return;
    }
    const sx = e.clientX, sy = e.clientY;
    const additive = e.shiftKey;
    const initialSel = additive ? new Set(state.selection) : new Set();
    if (!additive) setSelection([]);
    const r = viewportRect();
    let moved = false;
    function move(ev) {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      moved = true;
      const x1 = Math.min(sx, ev.clientX) - r.left;
      const y1 = Math.min(sy, ev.clientY) - r.top;
      const x2 = Math.max(sx, ev.clientX) - r.left;
      const y2 = Math.max(sy, ev.clientY) - r.top;
      marquee.hidden = false;
      marquee.style.left = x1 + 'px';
      marquee.style.top = y1 + 'px';
      marquee.style.width = (x2 - x1) + 'px';
      marquee.style.height = (y2 - y1) + 'px';
      const sc = state.view.scale;
      const w1 = { x: (x1 - state.view.x) / sc, y: (y1 - state.view.y) / sc };
      const w2 = { x: (x2 - state.view.x) / sc, y: (y2 - state.view.y) / sc };
      const ids = new Set(initialSel);
      for (const b of state.doc.blocks) {
        if (b.x < w2.x && b.x + b.w > w1.x && b.y < w2.y && b.y + b.h > w1.y) ids.add(b.id);
      }
      // 框选到组合内任意成员时整组选中
      for (const b of state.doc.blocks) {
        if (b.groupId && ids.has(b.id)) {
          for (const m of state.doc.blocks) if (m.groupId === b.groupId) ids.add(m.id);
        }
      }
      state.selection = ids;
      updateSelectionUI();
    }
    function up() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      marquee.hidden = true;
      marquee.style.width = '0';
      marquee.style.height = '0';
      if (moved) updateProps();
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function startPan(e) {
    cancelViewAnim();
    const sx = e.clientX, sy = e.clientY;
    const ox = state.view.x, oy = state.view.y;
    viewport.classList.add('panning');
    function move(ev) {
      state.view.x = ox + (ev.clientX - sx);
      state.view.y = oy + (ev.clientY - sy);
      applyView();
    }
    function up() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      viewport.classList.remove('panning');
      scheduleSave();
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function findScroller(blockEl) {
    const list = blockEl.querySelectorAll('textarea.block-editor, .md-render, .code-display, .md-source-view, .table-wrap, .text-display');
    for (const el of list) {
      if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) return el;
    }
    return list.length ? list[0] : null;
  }

  function tryScrollEl(el, horizontal, delta) {
    if (!el) return false;
    if (horizontal) {
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return false;
      if (delta > 0 ? el.scrollLeft >= max - 1 : el.scrollLeft <= 0) return false;
      el.scrollLeft = clamp(el.scrollLeft + delta, 0, max);
      return true;
    }
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0) return false;
    if (delta > 0 ? el.scrollTop >= max - 1 : el.scrollTop <= 0) return false;
    el.scrollTop = clamp(el.scrollTop + delta, 0, max);
    return true;
  }

  // 滚轮规则：悬浮在块上时优先滚块内，滚到边界再滚画布；Alt 强制画布；Shift 横向；Alt+Shift 强制横向
  function onWheel(e) {
    if (overlayOpen) return;
    e.preventDefault();
    closeCtxMenu();
    if (e.ctrlKey && !e.altKey) {
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0016));
      return;
    }
    const horizontal = e.shiftKey;
    const forceCanvas = e.altKey;
    const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
    if (delta === 0) return;
    if (!forceCanvas) {
      const blockEl = e.target.closest && e.target.closest('.block');
      if (blockEl) {
        const scroller = findScroller(blockEl);
        if (tryScrollEl(scroller, horizontal, delta)) return;
      }
    }
    if (horizontal) {
      state.view.x -= delta;
    } else {
      state.view.x -= e.deltaX;
      state.view.y -= e.deltaY;
    }
    applyView();
    scheduleSave();
  }

  function onViewportDblClick(e) {
    if (e.target.closest && e.target.closest('#props')) return;
    if (e.target.closest && e.target.closest('.block')) return;
    const p = screenToWorld(e.clientX, e.clientY);
    const b = makeBlock('text', Math.round(p.x - 16), Math.round(p.y - 14), 260, 90, { text: '' });
    insertBlock(b);

    enterEditing(b.id);
  }

  function onViewportContextMenu(e) {
    if (e.target.closest && e.target.closest('#props')) return;
    if (e.target.closest && e.target.closest('.block')) return;
    e.preventDefault();
    saveNow();
    if (state.selection.size) setSelection([]);
    showCtxMenu(e.clientX, e.clientY, 'canvas');
  }

  // ============ 块的增删改 ============
  function makeBlock(type, x, y, w, h, extra) {
    const b = { id: newId('b'), type, x, y, w, h, z: nextZ() };
    if (type === 'text') b.text = '';
    else if (type === 'markdown') { b.md = MD_TEMPLATE; b.mode = 'render'; }
    else if (type === 'code') { b.code = ''; b.lang = 'js'; }
    else if (type === 'image') { b.assetId = ''; b.alt = ''; }
    else if (type === 'video') { b.assetId = ''; }
    else if (type === 'table') { b.rows = [['列 1', '列 2', '列 3'], ['', '', '']]; b.header = true; }
    else if (type === 'rich') { b.items = [{ id: newId('it'), type: 'text', text: '' }]; }
    return Object.assign(b, extra || {});
  }

  function insertBlock(b) {
    const snap = snapshot();
    state.doc.blocks.push(b);
    createBlockEl(b);
    pushUndo(snap);
    scheduleSave();
    setSelection([b.id]);
    emptyHint.hidden = true;
    updateStatus();
    return b;
  }

  function centerPos(w, h) {
    const r = viewportRect();
    const c = screenToWorld(r.left + r.width / 2, r.top + r.height / 2);
    const jitter = (state.doc.blocks.length % 5) * 24;
    return { x: c.x - w / 2 + jitter, y: c.y - h / 2 + jitter };
  }

  function addBlockAtCenter(type) {
    const sizes = { text: [280, 100], markdown: [380, 260], code: [420, 200], image: [320, 220], video: [420, 260], table: [480, 180], rich: [440, 340] };
    const sz = sizes[type] || [300, 150];
    const p = centerPos(sz[0], sz[1]);
    const b = makeBlock(type, Math.round(p.x), Math.round(p.y), sz[0], sz[1]);
    insertBlock(b);
    if (type === 'text' || type === 'markdown' || type === 'code' || type === 'rich') enterEditing(b.id);
    return b;
  }

  function deleteSelection() {
    if (state.selectedConnector) { deleteConnector(state.selectedConnector); return; }
    if (!state.selection.size) return;
    const snap = snapshot();
    const ids = state.selection;
    state.doc.blocks = state.doc.blocks.filter((b) => !ids.has(b.id));
    for (const id of ids) {
      const el = blockEls.get(id);
      if (el) el.remove();
      blockEls.delete(id);
      const lab = nameEls.get(id);
      if (lab) { lab.remove(); nameEls.delete(id); }
    }
    if (state.editing && ids.has(state.editing)) state.editing = null;
    // 清理两端已失效的连接线
    if (Array.isArray(state.doc.connectors)) {
      state.doc.connectors = state.doc.connectors.filter((c) => refExists(c.a.ref) && refExists(c.b.ref));
    }
    state.selection = new Set();
    pushUndo(snap);
    updateSelectionUI();
    updateProps();
    updateStatus();
    renderConnectors();
    scheduleSave();
  }

  // ---------- 剪贴板：块复制（带标记）与表格 TSV ----------
  const IMG_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'];
  const VID_EXT = ['mp4', 'm4v', 'webm', 'ogv', 'mov', 'mkv'];
  const CODE_EXT_LANG = {
    c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', cs: 'csharp',
    java: 'java', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'ts', tsx: 'ts',
    css: 'css', html: 'html', htm: 'html', kt: 'kotlin', kts: 'kotlin', yaml: 'yaml', yml: 'yaml',
    toml: 'toml', ini: 'ini', cfg: 'ini', bat: 'bat', cmd: 'bat', sh: 'sh', bash: 'sh', zsh: 'sh',
    m: 'obj-c', mm: 'obj-c', cmake: 'cmake', d: 'D', diff: 'Diff', patch: 'Diff', gcode: 'GCode',
    nc: 'GCode', go: 'Go', jsp: 'jsp', json: 'json', log: 'log', lua: 'lua', php: 'php', py: 'python',
    ps1: 'powershell', rb: 'Ruby', rs: 'Rust', tex: 'Tex', vb: 'Vb', xml: 'xml',
  };
  function extOf(p) {
    const m = /\.([^./\\]+)$/.exec(String(p || ''));
    return m ? m[1].toLowerCase() : '';
  }
  function baseName(p) {
    const s = String(p || '');
    const m = /([^\\/]+)$/.exec(s);
    return m ? m[1] : s;
  }
  function pathToFileUrl(p) {
    let s = String(p).replace(/\\/g, '/');
    if (!s.startsWith('/')) s = '/' + s;
    return 'file://' + encodeURI(s).replace(/#/g, '%23').replace(/\?/g, '%3F');
  }
  function writeSystemText(text) {
    let ok = false;
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch (e) { ok = false; }
    if (!ok && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    return ok;
  }

  function blockToClipboardEl(b) {
    const w = document.createElement('div');
    const payload = JSON.parse(JSON.stringify(b));
    const assets = {};
    const collect = (assetId) => {
      const a = assetId && state.doc.assets[assetId];
      if (a && (a.path || a.data)) assets[assetId] = a.path ? { name: a.name || '', path: a.path } : { name: a.name || '', data: a.data };
    };
    if (b.type === 'image' || b.type === 'video') collect(b.assetId);
    if (b.type === 'rich' && Array.isArray(b.items)) for (const it of b.items) if (it.assetId) collect(it.assetId);
    if (Object.keys(assets).length) payload._assets = assets;
    w.setAttribute('data-kernote-block', encodeURIComponent(JSON.stringify(payload)));
    if (b.type === 'text') {
      const d = document.createElement('div');
      d.style.whiteSpace = 'pre-wrap';
      d.textContent = b.text || '';
      w.appendChild(d);
    } else if (b.type === 'markdown' || b.type === 'code') {
      const pre = document.createElement('pre');
      pre.textContent = (b.type === 'markdown' ? b.md : b.code) || '';
      w.appendChild(pre);
    } else if (b.type === 'image' || b.type === 'video') {
      const t = document.createElement(b.type);
      if (b.type === 'video') t.setAttribute('controls', '');
      const a = b.assetId && state.doc.assets[b.assetId];
      if (a && (a.path || a.data)) t.setAttribute('src', assetSrc(a));
      w.appendChild(t);
    } else if (b.type === 'table') {
      const tb = document.createElement('table');
      (b.rows || []).forEach((row) => {
        const tr = document.createElement('tr');
        row.forEach((cell) => {
          const td = document.createElement('td');
          td.textContent = cell;
          tr.appendChild(td);
        });
        tb.appendChild(tr);
      });
      w.appendChild(tb);
    } else if (b.type === 'rich') {
      (b.items || []).forEach((it) => {
        if (it.type === 'text') {
          const d = document.createElement('div');
          d.textContent = it.text || '';
          w.appendChild(d);
        } else if (it.type === 'markdown' || it.type === 'code') {
          const pre = document.createElement('pre');
          pre.textContent = (it.type === 'markdown' ? it.md : it.code) || '';
          w.appendChild(pre);
        } else if (it.type === 'image' || it.type === 'video' || it.type === 'audio') {
          const t = document.createElement(it.type);
          if (it.type !== 'image') t.setAttribute('controls', '');
          const a = it.assetId && state.doc.assets[it.assetId];
          if (a && (a.path || a.data)) t.setAttribute('src', assetSrc(a));
          w.appendChild(t);
        }
      });
    }
    return w;
  }

  // QQ 式剪贴板：复制块时记下「当时写进剪贴板的纯文本 + 块快照」；
  // 粘贴时如果剪贴板纯文本跟记录一致（中间没复制过别的内容），直接生成一份相同的块；
  // 不一致说明剪贴板已被换掉，作废记录，走普通粘贴
  function recordClipboard(blocks, plainText) {
    state.clipboard = { blocks: JSON.parse(JSON.stringify(blocks)), text: String(plainText == null ? '' : plainText) };
  }
  function clipboardStillOurs(text) {
    const rec = state.clipboard;
    if (!rec || !rec.blocks || !rec.blocks.length) return null;
    if (rec.text && text.trim() === rec.text.trim()) return rec.blocks;
    state.clipboard = null;
    return null;
  }

  function copySelection() {
    const blocks = selectedBlocks();
    if (!blocks.length) return;
    // 图片/视频块：像在资源管理器里右键复制文件一样，把真实文件放进剪贴板（CF_HDROP），可粘到其他应用
    const mediaPaths = [];
    let allMedia = true;
    for (const b of blocks) {
      if (b.type !== 'image' && b.type !== 'video') { allMedia = false; break; }
      const a = b.assetId && state.doc.assets[b.assetId];
      if (!a || !a.path) { allMedia = false; break; }
      mediaPaths.push(a.path);
    }
    if (allMedia && mediaPaths.length && window.ipc) {
      ipc('clipboardfileset', mediaPaths.join('\n')).then((ok) => {
        if (ok === 'true' || ok === true) showToast('已复制 ' + mediaPaths.length + ' 个文件');
        else showToast('复制文件到剪贴板失败');
      }).catch(() => showToast('复制文件到剪贴板失败'));
      recordClipboard(blocks, '');
      return;
    }
    // 单个表格块：复制为 TSV，可直接粘进 Excel
    if (blocks.length === 1 && blocks[0].type === 'table') {
      const tsv = (blocks[0].rows || []).map((r) => r.join('\t')).join('\n');
      writeSystemText(tsv);
      recordClipboard(blocks, tsv);
      showToast('已复制表格（TSV）');
      return;
    }
    // 离屏容器 + 真实选区复制：剪贴板得到 text/html（图片/媒体/文本真实内容）与 text/plain
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-99999px;top:0;width:600px;opacity:0;pointer-events:none;user-select:text;-webkit-user-select:text;';
    for (const b of blocks) holder.appendChild(blockToClipboardEl(b));
    document.body.appendChild(holder);
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(holder);
    sel.removeAllRanges();
    sel.addRange(range);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    const plain = holder.innerText || '';
    sel.removeAllRanges();
    holder.remove();
    if (!ok) {
      const txt = blocks.map((b) => b.text || b.md || b.code || '').filter(Boolean).join('\n\n');
      writeSystemText(txt);
      recordClipboard(blocks, txt);
    } else {
      recordClipboard(blocks, plain);
    }
    showToast('已复制 ' + blocks.length + ' 项');
  }

  function blocksFromClipboardHtml(html) {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const nodes = doc.querySelectorAll('[data-kernote-block]');
      if (!nodes.length) return null;
      const blocks = [];
      for (const node of nodes) {
        let payload;
        try { payload = JSON.parse(decodeURIComponent(node.getAttribute('data-kernote-block'))); } catch (e) { continue; }
        if (!payload || !payload.type) continue;
        const assets = payload._assets || {};
        delete payload._assets;
        payload.id = newId('b');
        if (Array.isArray(payload.items)) {
          for (const it of payload.items) {
            if (it.assetId && assets[it.assetId]) it.assetId = addAssetObject(assets[it.assetId], '');
          }
        }
        if (payload.assetId && assets[payload.assetId]) payload.assetId = addAssetObject(assets[payload.assetId], payload.alt || '');
        blocks.push(payload);
      }
      return blocks.length ? blocks : null;
    } catch (e) { return null; }
  }

  function pasteBlocks(blocks) {
    if (!blocks || !blocks.length) return;
    const snap = snapshot();
    const created = [];
    const gmap = new Map();
    for (const src of blocks) {
      const nb = JSON.parse(JSON.stringify(src));
      nb.id = newId('b');
      if (nb.groupId) {
        if (!gmap.has(nb.groupId)) gmap.set(nb.groupId, newId('g'));
        nb.groupId = gmap.get(nb.groupId);
      }
      nb.x = (nb.x || 0) + 24;
      nb.y = (nb.y || 0) + 24;
      nb.z = nextZ();
      state.doc.blocks.push(nb);
      createBlockEl(nb);
      created.push(nb.id);
    }
    pushUndo(snap);
    scheduleSave();
    setSelection(created);
    emptyHint.hidden = true;
    updateProps();
    showToast('已粘贴 ' + created.length + ' 项');
  }
  function cutSelection() {
    if (!state.selection.size) return;
    copySelection();
    deleteSelection();
  }
  function pasteClipboard() {
    if (!state.clipboard || !state.clipboard.blocks || !state.clipboard.blocks.length) return;
    const snap = snapshot();
    const created = [];
    const gmap = new Map();
    for (const src of state.clipboard.blocks) {
      const nb = JSON.parse(JSON.stringify(src));
      nb.id = newId('b');
      if (nb.groupId) {
        if (!gmap.has(nb.groupId)) gmap.set(nb.groupId, newId('g'));
        nb.groupId = gmap.get(nb.groupId);
      }
      nb.x += 24;
      nb.y += 24;
      nb.z = nextZ();
      state.doc.blocks.push(nb);
      createBlockEl(nb);
      created.push(nb.id);
    }
    for (const src of state.clipboard.blocks) { src.x += 24; src.y += 24; }
    pushUndo(snap);
    scheduleSave();
    setSelection(created);
    emptyHint.hidden = true;
    updateProps();
    showToast('已粘贴 ' + created.length + ' 项');
  }

  // ---------- 表格与文件粘贴 ----------
  function isTSV(text) {
    if (!text || text.indexOf('\t') === -1) return false;
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n').filter((l) => l !== '');
    if (!lines.length) return false;
    const n = lines[0].split('\t').length;
    return n > 1 && lines.every((l) => l.split('\t').length === n);
  }
  function parseTSV(text) {
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    const rows = lines.map((l) => l.split('\t'));
    const cols = Math.max(1, ...rows.map((r) => r.length));
    rows.forEach((r) => { while (r.length < cols) r.push(''); });
    return rows;
  }
  function parseCSV(text) {
    const rows = [];
    let row = [], cur = '', q = false;
    const s = String(text || '').replace(/\r\n?/g, '\n');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) {
        if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    while (rows.length && rows[rows.length - 1].every((x) => x === '')) rows.pop();
    if (!rows.length) return null;
    const cols = Math.max(1, ...rows.map((r) => r.length));
    rows.forEach((r) => { while (r.length < cols) r.push(''); });
    return rows;
  }
  function parseHtmlTable(html) {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const table = doc.querySelector('table');
      if (!table) return null;
      const rows = [];
      for (const tr of Array.from(table.querySelectorAll('tr'))) {
        const cells = Array.from(tr.children)
          .filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
          .map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim());
        if (cells.length) rows.push(cells);
      }
      if (!rows.length) return null;
      const cols = Math.max(1, ...rows.map((r) => r.length));
      rows.forEach((r) => { while (r.length < cols) r.push(''); });
      return rows;
    } catch (e) { return null; }
  }
  function insertTableFromRows(rows, pos) {
    if (!rows || !rows.length) return null;
    const cols = rows[0].length;
    const w = Math.min(760, Math.max(320, cols * 130));
    const h = Math.min(560, Math.max(110, rows.length * 34 + 30));
    const p = pos || centerPos(w, h);
    const b = makeBlock('table', Math.round(p.x), Math.round(p.y), w, h, { rows, header: false });
    insertBlock(b);
    return b;
  }
  function pasteIntoTable(b, text) {
    const active = document.activeElement;
    let r0 = 0, c0 = 0;
    if (active && active.closest) {
      const cell = active.closest('td,th');
      if (cell && cell.dataset && cell.dataset.r != null) {
        r0 = +cell.dataset.r || 0;
        c0 = +cell.dataset.c || 0;
      }
    }
    const rows = isTSV(text) ? parseTSV(text) : String(text).replace(/\r\n?/g, '\n').split('\n').map((l) => [l]);
    if (!rows.length) return;
    const snap = snapshot();
    if (!Array.isArray(b.rows)) b.rows = [['']];
    for (let r = 0; r < rows.length; r++) {
      const ri = r0 + r;
      while (b.rows.length <= ri) b.rows.push([]);
      for (let c = 0; c < rows[r].length; c++) {
        const ci = c0 + c;
        while (b.rows[ri].length <= ci) b.rows[ri].push('');
        b.rows[ri][ci] = rows[r][c];
      }
    }
    const cols = Math.max(1, ...b.rows.map((x) => x.length));
    b.rows.forEach((x) => { while (x.length < cols) x.push(''); });
    syncCellSizes(b);
    pushUndo(snap);
    renderBlock(b);
    scheduleSave();
    updateProps();
    renderBlockList();
    showToast('已粘贴 ' + rows.length + ' 行');
  }
  function insertFileLinkBlock(path, pos) {
    const name = baseName(path);
    const md = '[' + String(name).replace(/[[\]]/g, '') + '](' + pathToFileUrl(path) + ')';
    const p = pos || centerPos(340, 72);
    insertBlock(makeBlock('markdown', Math.round(p.x), Math.round(p.y), 340, 72, { md, mode: 'render' }));
  }
  // 剪贴板/截图工具放进系统临时目录的文件：复制进 KerNote.File 再引用，避免被清理后丢图
  function isTempFilePath(p) {
    return /(^|[\\/])AppData[\\/]Local[\\/]Temp[\\/]/i.test(String(p || '')) || /(^|[\\/])Temp[\\/]qcclip-/i.test(String(p || ''));
  }
  function docDir() {
    return state.docPath ? state.docPath.replace(/[\\/][^\\/]*$/, '') : '';
  }
  async function refPathForImport(p) {
    if (!window.ipc || !isTempFilePath(p)) return p;
    try {
      const np = await ipc('importasset', docDir() + '\n' + p);
      if (np) return np;
    } catch (e) { /* 复制失败则退回原路径 */ }
    return p;
  }
  async function importFilesByPaths(paths, basePos) {
    let off = 0;
    for (const p of paths) {
      const pos = basePos ? { x: basePos.x + off, y: basePos.y + off } : centerPos(340, 220);
      let name = baseName(p);
      const ext = extOf(p);
      try {
        if (IMG_EXT.includes(ext)) {
          const ref = await refPathForImport(p);
          if (ref !== p) name = baseName(ref);
          insertImageAsset(ref, name, pos);
        } else if (VID_EXT.includes(ext)) {
          const ref = await refPathForImport(p);
          if (ref !== p) name = baseName(ref);
          insertVideoAsset(ref, name, pos);
        } else if (ext === 'md' || ext === 'markdown') {
          const text = await ipc('readtext', p);
          insertBlock(makeBlock('markdown', Math.round(pos.x), Math.round(pos.y), 380, 260, { md: text, mode: 'render' }));
        } else if (ext === 'csv' || ext === 'tsv') {
          const text = await ipc('readtext', p);
          const rows = ext === 'csv' ? parseCSV(text) : parseTSV(text);
          if (rows && rows.length) insertTableFromRows(rows, pos);
          else insertBlock(makeBlock('text', Math.round(pos.x), Math.round(pos.y), 320, 140, { text }));
        } else if (CODE_EXT_LANG[ext]) {
          const text = await ipc('readtext', p);
          insertBlock(makeBlock('code', Math.round(pos.x), Math.round(pos.y), 420, 240, { code: text, lang: CODE_EXT_LANG[ext] }));
        } else if (ext === 'txt') {
          const text = await ipc('readtext', p);
          insertBlock(makeBlock('text', Math.round(pos.x), Math.round(pos.y), 340, 160, { text }));
        } else {
          insertFileLinkBlock(p, pos);
        }
      } catch (err) {
        showToast(name + ': ' + (err && err.message ? err.message : '处理失败'));
      }
      off += 24;
    }
  }
  // ============ 文本块自动尺寸 / 粘贴工具 ============
  function textSizeFor(text) {
    const lines = String(text || '').split('\n');
    const FS = 15;
    const weight = (l) => {
      let w = 0;
      for (const ch of l) w += ch.charCodeAt(0) > 0x2e80 ? 1 : 0.56;
      return w * FS;
    };
    let maxPx = 0;
    for (const l of lines) maxPx = Math.max(maxPx, weight(l));
    const w = Math.round(clamp(maxPx + 40, 220, 640));
    const inner = Math.max(60, w - 32);
    let rows = 0;
    for (const l of lines) rows += Math.max(1, Math.ceil(weight(l) / inner));
    const h = Math.round(clamp(rows * Math.round(FS * 1.6) + 26, 56, 460));
    return { w, h };
  }
  function insertTextBlockFromText(text, pos) {
    const sz = textSizeFor(text);
    const p = pos || centerPos(sz.w, sz.h);
    const b = makeBlock('text', Math.round(p.x), Math.round(p.y), sz.w, sz.h, { text });
    insertBlock(b);
    return b;
  }
  function revealPath(p) {
    if (!p || !window.ipc) return;
    ipc('reveal', p).then((r) => {
      if (r === 'missing') showToast('文件已不存在：' + baseName(p) + '（已在资源管理器中打开它原来的文件夹）');
    }).catch(() => {});
  }
  function mediaPathOf(b) {
    if (!b || (b.type !== 'image' && b.type !== 'video')) return '';
    const a = b.assetId && state.doc.assets[b.assetId];
    return (a && a.path) || '';
  }
  async function exportBlockAsFile(b) {
    if (!window.ipc) { showToast('仅桌面端支持导出文件'); return; }
    let ext = 'txt';
    let content = '';
    if (b.type === 'code') {
      const lang = String(b.lang || 'text');
      ext = lang === 'text' ? 'txt' : lang.replace(/[^\w+-]/g, '') || 'txt';
      content = b.code || '';
    } else if (b.type === 'markdown') { ext = 'md'; content = b.md || ''; }
    else if (b.type === 'text') { ext = 'txt'; content = b.text || ''; }
    else return;
    const base = String(b.name || TYPE_LABEL[b.type] || '未命名').replace(/[\\/:*?"<>|]/g, '_');
    const suggested = /\.[A-Za-z0-9]+$/.test(base) ? base : base + '.' + ext;
    try {
      const path = await ipc('dlgsaveas', suggested);
      if (!path) return;
      await ipc('writeknf', path + '\n' + content);
      showToast('已导出：' + path);
    } catch (e) {
      showToast('导出失败：' + ((e && e.message) || '未知原因'));
    }
  }
  function cleanClipboardPath(text) {
    let s = String(text || '').trim();
    const m = /^(["'“‘])([\s\S]*)(["'”’])$/.exec(s);
    if (m) s = m[2].trim();
    return s;
  }
  async function pasteAsMediaFromPath(text) {
    const p = cleanClipboardPath(text);
    if (!p) { showToast('剪贴板为空'); return; }
    await importFilesByPaths([p], null);
  }
  function pasteCodeBlock(text) {
    if (!text) return;
    const sz = textSizeFor(text);
    const w = Math.round(clamp(sz.w + 80, 320, 560));
    const h = Math.round(clamp(sz.h + 40, 140, 420));
    const p = centerPos(w, h);
    insertBlock(makeBlock('code', Math.round(p.x), Math.round(p.y), w, h, { code: text, lang: 'text' }));
  }
  function pasteMarkdownBlock(text) {
    if (!text) return;
    const sz = textSizeFor(text);
    const w = Math.round(clamp(sz.w, 320, 560));
    const h = Math.round(clamp(sz.h, 140, 420));
    const p = centerPos(w, h);
    insertBlock(makeBlock('markdown', Math.round(p.x), Math.round(p.y), w, h, { md: text, mode: 'render' }));
  }
  // 剪贴板位图（截图等）没有本地路径：先落到文档同目录的 KerNote.File 目录，再按路径引用
  async function pasteImageFileAsAsset(file) {
    try {
      const url = await readFileAsDataUrl(file);
      if (window.ipc) {
        const dir = state.docPath ? state.docPath.replace(/[\\/][^\\/]*$/, '') : '';
        // 剪贴板位图默认都叫 image.png，改成带时间戳的唯一名字，避免和旧图同名混淆
        let name = file && file.name ? String(file.name) : '';
        if (!name || !/\.[A-Za-z0-9]+$/.test(name) || /^image(\s*\(\d+\))?\.[A-Za-z0-9]+$/i.test(name)) {
          name = 'clip-' + Date.now() + '.png';
        }
        const path = await ipc('saveasset', dir + '\n' + name + '\n' + url);
        if (path) {
          insertImageAsset(path, baseName(path));
          return;
        }
      }
      insertImageAsset(url, (file && file.name) || '剪贴板图片');
    } catch (e) {
      showToast('粘贴图片失败');
    }
  }

  // 把一段文本按空白拆列成为表格：列数取最长一行，行数就是文本行数，缺的格子留空
  function textToTableRows(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() !== '');
    if (!lines.length) return null;
    const parsed = lines.map((l) => l.trim().split(/\s+/));
    const cols = Math.max(1, ...parsed.map((r) => r.length));
    return parsed.map((r) => {
      const row = r.slice();
      while (row.length < cols) row.push('');
      return row;
    });
  }
  function pasteTableBlock(text) {
    const rows = textToTableRows(text);
    if (!rows) { showToast('剪贴板里没有可用的文本'); return; }
    insertTableFromRows(rows);
  }

  async function pasteSmartFrom(info) {
    if (info.files && info.files.length) { await importFilesByPaths(info.files, null); return; }
    const text = info.text || '';
    if (!text) { showToast('剪贴板里没有可粘贴的内容'); return; }
    const rec = clipboardStillOurs(text);
    if (rec) { pasteBlocks(rec); return; }
    insertTextBlockFromText(text);
  }

  async function handleExternalPaste(text, html, files) {
    // 1) 资源管理器复制的文件路径
    let paths = [];
    if (window.ipc) {
      try { paths = JSON.parse((await ipc('clipboardfiles', '')) || '[]'); } catch (e) { paths = []; }
    }
    if (Array.isArray(paths) && paths.length) { await importFilesByPaths(paths, null); return; }
    // 2) HTML 表格（Excel / 网页）：优先于图片，Excel 复制时剪贴板同时带位图
    if (html && /<table[\s>]/i.test(html)) {
      const rows = parseHtmlTable(html);
      if (rows && rows.length) {
        const sel = selectedBlocks();
        if (sel.length === 1 && sel[0].type === 'table') {
          pasteIntoTable(sel[0], rows.map((r) => r.join('\t')).join('\n'));
        } else {
          insertTableFromRows(rows);
        }
        return;
      }
    }
    if (isTSV(text)) {
      const sel = selectedBlocks();
      if (sel.length === 1 && sel[0].type === 'table') { pasteIntoTable(sel[0], text); return; }
      insertTableFromRows(parseTSV(text));
      return;
    }
    // 3) 纯文本
    if (text) {
      const sel = selectedBlocks();
      if (sel.length === 1 && sel[0].type === 'table') { pasteIntoTable(sel[0], text); return; }
      insertTextBlockFromText(text);
      return;
    }
    // 4) 剪贴板里的图片文件（截图等）
    if (files && files.length) {
      const img = files.find((f) => f.type && f.type.startsWith('image/'));
      if (img) {
        pasteImageFileAsAsset(img);
        return;
      }
    }
    showToast('剪贴板里没有可粘贴的内容');
  }
  function duplicateSelection() {
    const blocks = selectedBlocks();
    if (!blocks.length) return;
    const snap = snapshot();
    const created = [];
    const gmap = new Map();
    for (const src of blocks) {
      const nb = JSON.parse(JSON.stringify(src));
      nb.id = newId('b');
      if (nb.groupId) {
        if (!gmap.has(nb.groupId)) gmap.set(nb.groupId, newId('g'));
        nb.groupId = gmap.get(nb.groupId);
      }
      nb.x += 24;
      nb.y += 24;
      nb.z = nextZ();
      state.doc.blocks.push(nb);
      createBlockEl(nb);
      created.push(nb.id);
    }
    pushUndo(snap);
    scheduleSave();
    setSelection(created);
    emptyHint.hidden = true;
    updateProps();
  }

  // ============ 层级与对齐 ============
  function normalizeZ() {
    const sorted = [...state.doc.blocks].sort((a, b) => (a.z || 0) - (b.z || 0));
    sorted.forEach((b, i) => {
      b.z = i + 1;
      const el = blockEls.get(b.id);
      if (el) el.style.zIndex = String(b.z);
    });
  }
  function layerOp(op) {
    const blocks = selectedBlocks();
    if (!blocks.length) return;
    const snap = snapshot();
    const zs = state.doc.blocks.map((b) => b.z || 0);
    const maxZ = zs.length ? Math.max(...zs) : 0;
    const minZ = zs.length ? Math.min(...zs) : 0;
    if (op === 'front') blocks.forEach((b, i) => { b.z = maxZ + 1 + i; });
    else if (op === 'back') blocks.forEach((b, i) => { b.z = minZ - 1 - (blocks.length - 1 - i); });
    else if (op === 'up') [...blocks].sort((a, b) => (b.z || 0) - (a.z || 0)).forEach((b) => { b.z = (b.z || 0) + 1.1; });
    else if (op === 'down') [...blocks].sort((a, b) => (a.z || 0) - (b.z || 0)).forEach((b) => { b.z = (b.z || 0) - 1.1; });
    normalizeZ();
    pushUndo(snap);
    scheduleSave();
  }

  const ALIGN_OPS = {
    left(blocks) {
      const min = Math.min(...blocks.map((b) => b.x));
      blocks.forEach((b) => { b.x = min; });
    },
    hcenter(blocks) {
      const min = Math.min(...blocks.map((b) => b.x));
      const max = Math.max(...blocks.map((b) => b.x + b.w));
      const c = (min + max) / 2;
      blocks.forEach((b) => { b.x = Math.round(c - b.w / 2); });
    },
    right(blocks) {
      const max = Math.max(...blocks.map((b) => b.x + b.w));
      blocks.forEach((b) => { b.x = max - b.w; });
    },
    top(blocks) {
      const min = Math.min(...blocks.map((b) => b.y));
      blocks.forEach((b) => { b.y = min; });
    },
    vcenter(blocks) {
      const min = Math.min(...blocks.map((b) => b.y));
      const max = Math.max(...blocks.map((b) => b.y + b.h));
      const c = (min + max) / 2;
      blocks.forEach((b) => { b.y = Math.round(c - b.h / 2); });
    },
    bottom(blocks) {
      const max = Math.max(...blocks.map((b) => b.y + b.h));
      blocks.forEach((b) => { b.y = max - b.h; });
    },
    hdist(blocks) {
      if (blocks.length < 3) return;
      const s = [...blocks].sort((a, b) => a.x - b.x);
      const min = s[0].x;
      const max = s[s.length - 1].x + s[s.length - 1].w;
      const totalW = s.reduce((a, b) => a + b.w, 0);
      const gap = (max - min - totalW) / (s.length - 1);
      let cur = min;
      for (const b of s) { b.x = Math.round(cur); cur += b.w + gap; }
    },
    vdist(blocks) {
      if (blocks.length < 3) return;
      const s = [...blocks].sort((a, b) => a.y - b.y);
      const min = s[0].y;
      const max = s[s.length - 1].y + s[s.length - 1].h;
      const totalH = s.reduce((a, b) => a + b.h, 0);
      const gap = (max - min - totalH) / (s.length - 1);
      let cur = min;
      for (const b of s) { b.y = Math.round(cur); cur += b.h + gap; }
    },
  };

  function alignSelection(op) {
    const blocks = selectedBlocks();
    if (blocks.length < 2) return;
    const fn = ALIGN_OPS[op];
    if (!fn) return;
    const snap = snapshot();
    fn(blocks);
    blocks.forEach(syncBox);
    updateHandles();
    updatePropsValues();
    pushUndo(snap);
    scheduleSave();
  }

  // ============ 表格操作 ============
  function syncCellSizes(b) {
    const rows = b.rows || [];
    const old = Array.isArray(b.cellSizes) ? b.cellSizes : [];
    b.cellSizes = rows.map((row, r) => row.map((_, c) => (old[r] && old[r][c]) || 0));
  }
  function tableOp(b, op) {
    const rows = b.rows || (b.rows = [['列 1', '列 2', '列 3']]);
    const snap = snapshot();
    if (op === 'add-row') {
      const cols = rows[0] ? rows[0].length : 3;
      rows.push(new Array(cols).fill(''));
    } else if (op === 'del-row') {
      if (rows.length > 1) rows.pop();
    } else if (op === 'add-col') {
      rows.forEach((r) => r.push(''));
    } else if (op === 'del-col') {
      if (rows[0] && rows[0].length > 1) rows.forEach((r) => r.pop());
    } else if (op === 'toggle-head') {
      b.header = !b.header;
    }
    if (op !== 'toggle-head') syncCellSizes(b);
    pushUndo(snap);
    renderBlock(b);
    scheduleSave();
    updateProps();
    renderBlockList();
  }

  // ============ 资源 ============
  // 图片/视频以绝对路径引用（http://kasset.localhost/<编码路径>），不把文件内容存进文档
  let assetVer = 0;
  function assetUrl(path) {
    return 'http://kasset.localhost/' + encodeURIComponent(path) + (assetVer ? '?v=' + assetVer : '');
  }
  function assetSrc(asset) {
    if (!asset) return '';
    if (asset.path) return assetUrl(asset.path);
    return asset.data || '';
  }
  function newAssetId() {
    return 'a' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e6).toString(36);
  }
  // src 是绝对路径则记为 path 引用；是 data: URL（如剪贴板位图）则内嵌
  function addAssetRecord(src, name) {
    const assetId = newAssetId();
    if (typeof src === 'string' && src && !src.startsWith('data:')) {
      state.doc.assets[assetId] = { name: name || '', path: src };
    } else {
      state.doc.assets[assetId] = { name: name || '', data: src || '' };
    }
    return assetId;
  }
  function addAssetObject(obj, name) {
    if (!obj) return '';
    if (obj.path) {
      const assetId = newAssetId();
      state.doc.assets[assetId] = { name: name || obj.name || '', path: obj.path };
      return assetId;
    }
    if (obj.data) return addAssetRecord(obj.data, name || obj.name || '');
    return '';
  }

  function insertImageAsset(src, name, pos) {
    const img = new Image();
    img.onload = function () {
      let w = img.naturalWidth || 320;
      let h = img.naturalHeight || 220;
      h = Math.max(h, 60);
      if (w > 360) { h = Math.round(h * 360 / w); w = 360; }
      const assetId = addAssetRecord(src, name || '图片');
      const p = pos || centerPos(w, h);
      const b = makeBlock('image', Math.round(p.x), Math.round(p.y), w, h, { assetId, alt: name || '' });
      insertBlock(b);
    };
    img.onerror = function () { showToast('无法读取图片'); };
    img.src = typeof src === 'string' && !src.startsWith('data:') ? assetUrl(src) : src;
  }

  function insertVideoAsset(src, name, pos) {
    const assetId = addAssetRecord(src, name || '视频');
    const w = 420, h = 260;
    const p = pos || centerPos(w, h);
    const b = makeBlock('video', Math.round(p.x), Math.round(p.y), w, h, { assetId });
    insertBlock(b);
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(file);
    });
  }

  // ============ 视频自绘控件 ============
  function fmtMediaTime(t) {
    if (!isFinite(t) || t < 0) t = 0;
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  function mountVideo(wrap, src) {
    wrap.innerHTML = '<video class="block-video" preload="metadata" playsinline></video>' +
      '<div class="vctl" data-no-drag>' +
        '<button class="vctl-btn v-play" type="button" aria-label="播放"></button>' +
        '<input class="v-seek" type="range" min="0" max="1000" step="1" value="0" aria-label="播放进度">' +
        '<span class="v-time">0:00 / 0:00</span>' +
        '<button class="vctl-btn v-mute" type="button" aria-label="静音"></button>' +
      '</div>';
    const video = $('video', wrap);
    video.src = src;
    const playBtn = $('.v-play', wrap);
    const seek = $('.v-seek', wrap);
    const timeEl = $('.v-time', wrap);
    const muteBtn = $('.v-mute', wrap);
    let seeking = false;
    const syncPlay = () => { playBtn.innerHTML = window.ICONS.svg(video.paused ? 'play' : 'pause', 16); };
    const syncMute = () => { muteBtn.innerHTML = window.ICONS.svg(video.muted ? 'mute' : 'volume', 16); };
    const syncTime = () => {
      timeEl.textContent = fmtMediaTime(video.currentTime) + ' / ' + fmtMediaTime(video.duration);
      if (!seeking && isFinite(video.duration) && video.duration > 0) {
        seek.value = String(Math.round(video.currentTime / video.duration * 1000));
      }
    };
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    });
    muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      video.muted = !video.muted;
      syncMute();
    });
    seek.addEventListener('pointerdown', (e) => { seeking = true; e.stopPropagation(); });
    seek.addEventListener('input', () => {
      if (isFinite(video.duration) && video.duration > 0) video.currentTime = (+seek.value / 1000) * video.duration;
    });
    const endSeek = () => { seeking = false; };
    seek.addEventListener('pointerup', endSeek);
    seek.addEventListener('change', endSeek);
    video.addEventListener('play', syncPlay);
    video.addEventListener('pause', syncPlay);
    video.addEventListener('ended', syncPlay);
    video.addEventListener('loadedmetadata', syncTime);
    video.addEventListener('timeupdate', () => { if (!seeking) syncTime(); });
    video.addEventListener('volumechange', syncMute);
    // 拖动块的那一下点击不切换播放：位移超过阈值或块刚被拖动过都忽略
    let downX = 0, downY = 0;
    video.addEventListener('pointerdown', (e) => { downX = e.screenX; downY = e.screenY; });
    video.addEventListener('click', (e) => {
      if (Math.hypot(e.screenX - downX, e.screenY - downY) > 4) return;
      if (state.justDragged) return;
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    });
    syncPlay();
    syncMute();
    syncTime();
  }

  // 把以前指向系统临时目录的资源迁移进 KerNote.File
  async function migrateTempAssets() {
    const assets = state.doc.assets || {};
    let changed = false;
    for (const id of Object.keys(assets)) {
      const a = assets[id];
      if (!a || !a.path || !window.ipc) continue;
      // 需要迁移的：临时目录里的文件；以及早期落在 %APPDATA%\KerNote\KerNote.File 里的副本（统一挪到 exe/.knf 同目录）
      const needs = isTempFilePath(a.path) || /[\\/]AppData[\\/]Roaming[\\/]KerNote[\\/]KerNote\.File[\\/]/i.test(a.path);
      if (!needs) continue;
      try {
        const np = await ipc('importasset', docDir() + '\n' + a.path);
        if (np && np !== a.path) {
          if (np.replace(/\\/g, '/') !== a.path.replace(/\\/g, '/')) { a.path = np; a.name = baseName(np); changed = true; }
        }
      } catch (e) { /* 源文件已被清理，保持原样 */ }
    }
    if (changed) { scheduleSave(); fullRender(); }
  }

  // 清理孤儿资源记录（只清记录，不再自动删除磁盘文件，避免误删）
  async function cleanupOrphanAssets() {
    const used = new Set();
    for (const b of state.doc.blocks) {
      if (b.assetId) used.add(b.assetId);
      if (b.type === 'rich' && Array.isArray(b.items)) for (const it of b.items) if (it.assetId) used.add(it.assetId);
    }
    const assets = state.doc.assets || {};
    let changed = false;
    for (const id of Object.keys(assets)) {
      if (used.has(id)) continue;
      delete assets[id];
      changed = true;
    }
    if (changed) scheduleSave();
  }

  // 校验/恢复所有被引用的资源文件：存在则备份一份到 %APPDATA%\KerNote\asset-backup，
  // 丢失则从备份自动还原回原路径
  async function restoreAssets() {
    if (!window.ipc) return;
    const assets = state.doc.assets || {};
    let restored = 0;
    for (const id of Object.keys(assets)) {
      const a = assets[id];
      if (!a || !a.path) continue;
      try {
        const r = await ipc('restoreasset', a.path);
        if (r === 'restored') restored++;
      } catch (e) { /* 忽略单个失败 */ }
    }
    if (restored > 0) {
      assetVer = Date.now();
      fullRender();
      updateProps();
      showToast('已从备份恢复 ' + restored + ' 个丢失的资源文件');
    }
  }

  // 来自 Rust 外壳的文件拖放
  window.__onFilesDropped = async function (items, px, py) {
    if (!Array.isArray(items)) return;
    const dpr = window.devicePixelRatio || 1;
    const cursor = screenToWorld(px / dpr, py / dpr);
    let off = 0;
    for (const it of items) {
      if (!it) continue;
      const pos = { x: cursor.x + off, y: cursor.y + off };
      if (it.kind === 'error') { showToast((it.name || '文件') + ': ' + (it.error || '无法读取')); continue; }
      if (it.kind === 'image' && it.path) {
        const ref = await refPathForImport(it.path);
        insertImageAsset(ref, baseName(ref), pos); off += 24; continue;
      }
      if (it.kind === 'video' && it.path) {
        const ref = await refPathForImport(it.path);
        insertVideoAsset(ref, baseName(ref), pos); off += 24; continue;
      }
      const ext = extOf(it.path || it.name || '');
      if (it.kind === 'markdown' || it.kind === 'text') {
        if (ext === 'md' || ext === 'markdown') {
          insertBlock(makeBlock('markdown', Math.round(pos.x), Math.round(pos.y), 380, 260, { md: it.text || '', mode: 'render' }));
        } else if (ext === 'csv' || ext === 'tsv') {
          const rows = ext === 'csv' ? parseCSV(it.text || '') : parseTSV(it.text || '');
          if (rows && rows.length) {
            insertBlock(makeBlock('table', Math.round(pos.x), Math.round(pos.y), Math.min(760, Math.max(320, rows[0].length * 130)), Math.min(560, Math.max(110, rows.length * 34 + 30)), { rows, header: false }));
          }
        } else if (CODE_EXT_LANG[ext]) {
          insertBlock(makeBlock('code', Math.round(pos.x), Math.round(pos.y), 420, 240, { code: it.text || '', lang: CODE_EXT_LANG[ext] }));
        } else {
          insertBlock(makeBlock('text', Math.round(pos.x), Math.round(pos.y), 340, 160, { text: it.text || '' }));
        }
        off += 24; continue;
      }
      if (it.path) { insertFileLinkBlock(it.path, pos); off += 24; }
    }
  };

  // ============ 流程连接线 ============
  const CONN_COLORS = ['#8A8A8A', '#3A5F8A', '#B3261E', '#C26A2B', '#3E7C4A', '#6E56A8', '#2B8A8A', '#B08A1E'];
  const connEls = new Map();

  function resolveRefRect(ref) {
    if (!ref) return null;
    const b = blockById(ref);
    if (b) return { x: b.x, y: b.y, w: b.w, h: b.h };
    const members = state.doc.blocks.filter((m) => m.groupId === ref);
    if (!members.length) return null;
    const bb = boundsOf(members);
    return { x: bb.minX, y: bb.minY, w: bb.maxX - bb.minX, h: bb.maxY - bb.minY };
  }
  function refExists(ref) {
    return !!resolveRefRect(ref);
  }
  function refOwnerIds(ref) {
    const b = blockById(ref);
    if (b) return [b.id];
    return state.doc.blocks.filter((m) => m.groupId === ref).map((m) => m.id);
  }
  function anchorPoint(rect, side, t) {
    t = clamp(t, 0, 1);
    if (side === 'n') return { x: rect.x + rect.w * t, y: rect.y };
    if (side === 's') return { x: rect.x + rect.w * t, y: rect.y + rect.h };
    if (side === 'w') return { x: rect.x, y: rect.y + rect.h * t };
    return { x: rect.x + rect.w, y: rect.y + rect.h * t };
  }
  function sideNormal(side) {
    if (side === 'n') return { x: 0, y: -1 };
    if (side === 's') return { x: 0, y: 1 };
    if (side === 'w') return { x: -1, y: 0 };
    return { x: 1, y: 0 };
  }
  function projectToRect(rect, px, py) {
    const cands = [
      { side: 'n', t: clamp((px - rect.x) / Math.max(1, rect.w), 0, 1) },
      { side: 's', t: clamp((px - rect.x) / Math.max(1, rect.w), 0, 1) },
      { side: 'w', t: clamp((py - rect.y) / Math.max(1, rect.h), 0, 1) },
      { side: 'e', t: clamp((py - rect.y) / Math.max(1, rect.h), 0, 1) },
    ];
    for (const c of cands) {
      const p = anchorPoint(rect, c.side, c.t);
      c.dist = Math.hypot(p.x - px, p.y - py);
    }
    cands.sort((a, b) => a.dist - b.dist);
    return { side: cands[0].side, t: cands[0].t };
  }
  function defaultAnchor(rect, toward) {
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
    const dx = toward.x - cx, dy = toward.y - cy;
    if (Math.abs(dx) * rect.h > Math.abs(dy) * rect.w) {
      return { side: dx >= 0 ? 'e' : 'w', t: clamp((toward.y - rect.y) / Math.max(1, rect.h), 0.15, 0.85) };
    }
    return { side: dy >= 0 ? 's' : 'n', t: clamp((toward.x - rect.x) / Math.max(1, rect.w), 0.15, 0.85) };
  }
  function sampleCubic(p0, c1, c2, p3, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, mt = 1 - t;
      pts.push({
        x: mt * mt * mt * p0.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * p3.x,
        y: mt * mt * mt * p0.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * p3.y,
      });
    }
    return pts;
  }
  function segIntersectsRect(a, b, r, pad) {
    const x1 = r.x - pad, y1 = r.y - pad, x2 = r.x + r.w + pad, y2 = r.y + r.h + pad;
    if (Math.max(a.x, b.x) < x1 || Math.min(a.x, b.x) > x2 || Math.max(a.y, b.y) < y1 || Math.min(a.y, b.y) > y2) return false;
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    const p = [-dx, dx, -dy, dy];
    const q = [a.x - x1, x2 - a.x, a.y - y1, y2 - a.y];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return false;
      } else {
        const t = q[i] / p[i];
        if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
      }
    }
    return t0 <= t1;
  }
  function pathHitsRect(pts, r, pad) {
    for (let i = 1; i < pts.length; i++) {
      if (segIntersectsRect(pts[i - 1], pts[i], r, pad)) return true;
    }
    return false;
  }
  // 路由：优先弯曲绕开块体，实在绕不开才选碰撞最少的路径
  function routeConnector(conn) {
    const ra = resolveRefRect(conn.a.ref);
    const rb = resolveRefRect(conn.b.ref);
    if (!ra || !rb) return null;
    const p0 = anchorPoint(ra, conn.a.side, conn.a.t);
    const n0 = sideNormal(conn.a.side);
    const p3 = anchorPoint(rb, conn.b.side, conn.b.t);
    const n3 = sideNormal(conn.b.side);
    const owners = new Set([...refOwnerIds(conn.a.ref), ...refOwnerIds(conn.b.ref)]);
    const obstacles = state.doc.blocks.filter((b) => !owners.has(b.id)).map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
    const dist = Math.max(1, Math.hypot(p3.x - p0.x, p3.y - p0.y));
    const cands = [];
    for (const s of [0.45, 0.8, 1.3, 0.25, 1.9]) {
      const d = clamp(dist * s, 18, 600);
      cands.push({
        c1: { x: p0.x + n0.x * d, y: p0.y + n0.y * d },
        c2: { x: p3.x + n3.x * d, y: p3.y + n3.y * d },
      });
    }
    cands.push({
      c1: { x: p0.x + (p3.x - p0.x) / 3, y: p0.y + (p3.y - p0.y) / 3 },
      c2: { x: p0.x + ((p3.x - p0.x) * 2) / 3, y: p0.y + ((p3.y - p0.y) * 2) / 3 },
    });
    let best = null;
    for (const c of cands) {
      const pts = sampleCubic(p0, c.c1, c.c2, p3, 28);
      let hits = 0;
      for (const r of obstacles) {
        if (pathHitsRect(pts, r, 6)) hits++;
      }
      if (!best || hits < best.hits) best = { hits, c, pts };
      if (hits === 0) break;
    }
    return { p0, p3, c1: best.c.c1, c2: best.c.c2, hits: best.hits };
  }

  // 拖动/缩放块时按帧节流刷新连接线，避免线路滞后
  let connRaf = 0;
  function scheduleConnectors() {
    if (connRaf) return;
    connRaf = requestAnimationFrame(() => {
      connRaf = 0;
      renderConnectors();
    });
  }

  function renderConnectors() {
    if (!connLayer.parentNode) return;
    const list = Array.isArray(state.doc.connectors) ? state.doc.connectors : [];
    for (const [id, e] of Array.from(connEls)) {
      if (!list.some((c) => c.id === id)) {
        e.path.remove();
        e.hit.remove();
        connEls.delete(id);
      }
    }
    for (const conn of list) {
      const geo = routeConnector(conn);
      let e = connEls.get(conn.id);
      if (!e) {
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('class', 'conn-path');
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('vector-effect', 'non-scaling-stroke');
        const hit = document.createElementNS(SVG_NS, 'path');
        hit.setAttribute('class', 'conn-hit');
        hit.setAttribute('fill', 'none');
        hit.setAttribute('stroke', 'transparent');
        hit.setAttribute('vector-effect', 'non-scaling-stroke');
        hit.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0) return;
          ev.stopPropagation();
          ev.preventDefault();
          selectConnector(conn.id);
        });
        e = { path, hit };
        connEls.set(conn.id, e);
      }
      if (!geo || !refVisible(conn.a.ref) || !refVisible(conn.b.ref)) {
        e.path.style.display = 'none';
        e.hit.style.display = 'none';
        continue;
      }
      e.path.style.display = '';
      e.hit.style.display = '';
      const d = 'M ' + geo.p0.x.toFixed(2) + ' ' + geo.p0.y.toFixed(2) + ' C ' + geo.c1.x.toFixed(2) + ' ' + geo.c1.y.toFixed(2) + ', ' + geo.c2.x.toFixed(2) + ' ' + geo.c2.y.toFixed(2) + ', ' + geo.p3.x.toFixed(2) + ' ' + geo.p3.y.toFixed(2);
      e.path.setAttribute('d', d);
      e.hit.setAttribute('d', d);
      e.path.setAttribute('stroke', conn.color || CONN_COLORS[1]);
      e.path.setAttribute('stroke-width', String(conn.width || 2));
      e.hit.setAttribute('stroke-width', String((conn.width || 2) + 14));
    }
    // 顺序：数组先来的在下、后来者在上
    for (const conn of list) {
      const e = connEls.get(conn.id);
      if (e) {
        connLayer.appendChild(e.path);
        connLayer.appendChild(e.hit);
      }
    }
    renderConnectorHandles();
  }

  function renderConnectorHandles() {
    connHandles.innerHTML = '';
    const list = Array.isArray(state.doc.connectors) ? state.doc.connectors : [];
    for (const conn of list) {
      if (!refVisible(conn.a.ref) || !refVisible(conn.b.ref)) continue;
      const active = conn.id === state.selectedConnector;
      for (const key of ['a', 'b']) {
        const end = conn[key];
        const rect = resolveRefRect(end.ref);
        if (!rect) continue;
        const p = anchorPoint(rect, end.side, end.t);
        const anchor = document.createElement('div');
        anchor.className = 'handle-anchor';
        anchor.style.left = p.x + 'px';
        anchor.style.top = p.y + 'px';
        const dot = document.createElement('div');
        dot.className = 'conn-handle' + (active ? ' active' : '');
        dot.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0) return;
          ev.stopPropagation();
          selectConnector(conn.id);
          startAnchorDrag(ev, conn, key);
        });
        anchor.appendChild(dot);
        connHandles.appendChild(anchor);
      }
    }
  }

  function startAnchorDrag(ev, conn, endKey) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const snap = snapshot();
    const end = conn[endKey];
    let moved = false;
    function move(e2) {
      const w = screenToWorld(e2.clientX, e2.clientY);
      const rect = resolveRefRect(end.ref);
      if (!rect) return;
      const pr = projectToRect(rect, w.x, w.y);
      if (pr.side !== end.side || Math.abs(pr.t - end.t) > 0.0001) moved = true;
      end.side = pr.side;
      end.t = Math.round(pr.t * 1000) / 1000;
      renderConnectors();
    }
    function up() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) { pushUndo(snap); scheduleSave(); }
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function selectConnector(id) {
    if (state.editing) exitEditing();
    state.selection = new Set();
    state.selectedConnector = id;
    updateSelectionUI();
    updateProps();
    renderConnectors();
  }
  function deleteConnector(id) {
    const snap = snapshot();
    state.doc.connectors = (state.doc.connectors || []).filter((c) => c.id !== id);
    if (state.selectedConnector === id) state.selectedConnector = null;
    pushUndo(snap);
    scheduleSave();
    renderConnectors();
    updateProps();
    showToast('已删除连接线');
  }
  function setConnectMode(on) {
    state.connectMode = !!on;
    if (!on) state.connectFrom = null;
    viewport.classList.toggle('connect-mode', state.connectMode);
    if (state.connectMode) showToast('依次点击起点块和终点块，Esc 取消');
  }
  // 可拖动绘制的工具（图片、视频、流程线除外）
  const CREATE_TOOLS = { text: [220, 100], markdown: [340, 220], code: [380, 220], table: [420, 160], rich: [380, 240] };
  function setTool(tool) {
    state.tool = CREATE_TOOLS[tool] ? tool : 'select';
    if (state.connectMode) setConnectMode(false);
    viewport.classList.toggle('create-mode', !!CREATE_TOOLS[state.tool]);
    syncToolActive();
  }
  function syncToolActive() {
    const tool = state.tool || 'select';
    $$('#toolbar [data-tool]').forEach((b) => {
      const act = b.dataset.tool === 'connect' ? state.connectMode : (!state.connectMode && tool === 'select');
      b.classList.toggle('active', act);
    });
    $$('#toolbar [data-add]').forEach((b) => {
      b.classList.toggle('active', !state.connectMode && tool === b.dataset.add);
    });
  }
  // Ctrl+Y：用一条连接线连接当前恰好选中的两个块
  function connectSelectedPair() {
    const sel = selectedBlocks();
    if (sel.length !== 2) { showToast('操作无效：请恰好选中两个块'); return; }
    const ra = sel[0].groupId || sel[0].id;
    const rb = sel[1].groupId || sel[1].id;
    if (ra === rb) { showToast('操作无效：两个块属于同一组合'); return; }
    createConnector(ra, rb);
  }

  function connectClick(b) {
    const ref = b.groupId || b.id;
    if (!state.connectFrom) {
      state.connectFrom = ref;
      showToast('起点已选，点击终点块');
      return;
    }
    if (state.connectFrom === ref) {
      showToast('起点和终点不能是同一个块');
      return;
    }
    createConnector(state.connectFrom, ref);
  }
  function createConnector(refA, refB) {
    const ra = resolveRefRect(refA);
    const rb = resolveRefRect(refB);
    if (!ra || !rb) return;
    const ca = { x: ra.x + ra.w / 2, y: ra.y + ra.h / 2 };
    const cb = { x: rb.x + rb.w / 2, y: rb.y + rb.h / 2 };
    const anchA = defaultAnchor(ra, cb);
    const anchB = defaultAnchor(rb, ca);
    const conn = { id: newId('c'), a: { ref: refA, side: anchA.side, t: anchA.t }, b: { ref: refB, side: anchB.side, t: anchB.t }, color: CONN_COLORS[1], width: 2 };
    const snap = snapshot();
    if (!Array.isArray(state.doc.connectors)) state.doc.connectors = [];
    state.doc.connectors.push(conn);
    pushUndo(snap);
    setConnectMode(false);
    syncToolActive();
    scheduleSave();
    selectConnector(conn.id);
    showToast('已创建连接线，可在面板里改颜色与粗细');
  }

  function renderConnectorProps(conn) {
    propsPanel.hidden = false;
    let connSnap = snapshot();
    let html = '<div class="props-head"><span class="props-type">流程连接线</span><button class="icon-btn sm" id="props-close" title="取消选择">' + window.ICONS.svg('close', 14) + '</button></div>';
    html += '<div class="props-label">颜色</div><div class="props-row conn-colors">' + CONN_COLORS.map((c) => '<button class="conn-swatch' + (conn.color === c ? ' on' : '') + '" data-color="' + c + '" style="background:' + c + '" title="' + c + '"></button>').join('') + '</div>';
    html += '<div class="props-field" style="margin-top:10px"><label id="conn-width-label">粗细 (' + (conn.width || 2) + ' px)</label><input id="conn-width" type="range" min="1" max="8" step="0.5" value="' + (conn.width || 2) + '"></div>';
    html += '<div class="props-row"><button class="chip-btn" data-conn="del">删除连接线</button></div>';
    propsPanel.innerHTML = html;
    $('#props-close', propsPanel).addEventListener('click', () => { state.selectedConnector = null; updateSelectionUI(); updateProps(); renderConnectors(); });
    $$('.conn-swatch', propsPanel).forEach((btn) => {
      btn.addEventListener('click', () => {
        connSnap = snapshot();
        conn.color = btn.dataset.color;
        pushUndo(connSnap);
        connSnap = snapshot();
        scheduleSave();
        updateProps();
        renderConnectors();
      });
    });
    const widthInput = $('#conn-width', propsPanel);
    if (widthInput) {
      widthInput.addEventListener('input', () => {
        conn.width = parseFloat(widthInput.value) || 2;
        const lab = $('#conn-width-label', propsPanel);
        if (lab) lab.textContent = '粗细 (' + conn.width + ' px)';
        renderConnectors();
      });
      widthInput.addEventListener('change', () => {
        pushUndo(connSnap);
        connSnap = snapshot();
        scheduleSave();
      });
    }
    const del = $('[data-conn="del"]', propsPanel);
    if (del) del.addEventListener('click', () => deleteConnector(conn.id));
  }

  // ============ 属性面板 ============
  function numField(label, prop, value) {
    return '<label>' + label + '<input type="number" data-prop="' + prop + '" value="' + value + '"></label>';
  }
  function iconBtn(icon, title, act, cls) {
    return '<button class="icon-btn sm ' + (cls || '') + '" data-layer="' + act + '" title="' + title + '">' + window.ICONS.svg(icon, 15) + '</button>';
  }

  function updateProps() {
    if (state.selectedConnector) {
      const conn = (state.doc.connectors || []).find((c) => c.id === state.selectedConnector);
      if (conn) { renderConnectorProps(conn); return; }
      state.selectedConnector = null;
    }
    const blocks = selectedBlocks();
    if (!blocks.length) {
      propsPanel.hidden = true;
      propsPanel.innerHTML = '';
      return;
    }
    propsPanel.hidden = false;
    if (blocks.length > 1) {
      let html = '<div class="props-head"><span class="props-type">已选 ' + blocks.length + ' 项</span><button class="icon-btn sm" id="props-close" title="取消选择">' + window.ICONS.svg('close', 14) + '</button></div>';
      html += '<div class="props-label">对齐与分布</div><div class="props-row">';
      const al = [['left', '左对齐'], ['hcenter', '水平居中'], ['right', '右对齐'], ['top', '顶对齐'], ['vcenter', '垂直居中'], ['bottom', '底对齐'], ['hdist', '水平等距'], ['vdist', '垂直等距']];
      for (const [op, label] of al) html += '<button class="chip-btn" data-align="' + op + '">' + label + '</button>';
      html += '</div>';
      html += '<div class="props-row"><button class="chip-btn" data-layer="dup">复制副本</button><button class="chip-btn" data-layer="del">删除</button></div>';
      propsPanel.innerHTML = html;
      bindPropsCommon();
      return;
    }
    const b = blocks[0];
    let html = '<div class="props-head"><span class="props-type">' + TYPE_LABEL[b.type] + '块</span><button class="icon-btn sm" id="props-close" title="取消选择">' + window.ICONS.svg('close', 14) + '</button></div>';
    html += '<div class="props-grid">' + numField('X', 'x', Math.round(b.x)) + numField('Y', 'y', Math.round(b.y)) + numField('宽', 'w', Math.round(b.w)) + numField('高', 'h', Math.round(b.h)) + '</div>';
    html += '<div class="props-field"><label>块名称（留空则不显示）</label><input id="blk-name" maxlength="80" value="' + escHtml(b.name || '') + '"></div>';

    if (b.type === 'markdown') {
      const mode = b.mode || 'render';
      html += '<div class="props-label">显示方式</div><div class="seg" id="seg-md">' +
        '<button data-mode="render" class="' + (mode === 'render' ? 'on' : '') + '">渲染</button>' +
        '<button data-mode="source" class="' + (mode === 'source' ? 'on' : '') + '">源码</button></div>';
    }
    if (b.type === 'code') {
      html += '<div class="props-field" style="margin-top:10px"><label>语言</label><select id="sel-lang">' +
        LANGS.map((l) => '<option value="' + l + '"' + ((window.MD.normLang(b.lang || 'js') === window.MD.normLang(l)) ? ' selected' : '') + '>' + l + '</option>').join('') +
        '</select></div>';
    }
    if (b.type === 'table') {
      const lc = lastCellRC && lastCellRC.blockId === b.id ? lastCellRC : null;
      const csize = lc && b.cellSizes && b.cellSizes[lc.r] ? (b.cellSizes[lc.r][lc.c] || 0) : 0;
      html += '<div class="props-label" style="margin-top:10px">表格操作</div><div class="props-row">' +
        '<button class="chip-btn" data-table="add-row">加行</button>' +
        '<button class="chip-btn" data-table="add-col">加列</button>' +
        '<button class="chip-btn" data-table="del-row">删行</button>' +
        '<button class="chip-btn" data-table="del-col">删列</button>' +
        '<button class="chip-btn" data-table="toggle-head">' + (b.header ? '取消表头' : '设为表头') + '</button></div>';
      html += '<div class="props-field" style="margin-top:10px"><label>单元格字号 (px，留空恢复默认)</label><input id="cell-size-input" type="number" min="6" max="96" value="' + (csize || '') + '"></div>';
    }
    if (b.type === 'image') {
      html += '<div class="props-field" style="margin-top:10px"><label>说明文字</label><input id="img-alt" value="' + escHtml(b.alt || '') + '"></div>';
    }
    html += '<div class="props-label" style="margin-top:10px">层级</div><div class="props-row">' +
      iconBtn('front', '置顶', 'front') + iconBtn('up', '上移一层', 'up') + iconBtn('down', '下移一层', 'down') + iconBtn('back', '置底', 'back') + '</div>';
    html += '<div class="props-row">' + iconBtn('copy', '复制副本 (Ctrl+D)', 'dup') + iconBtn('trash', '删除 (Delete)', 'del', 'danger') + '</div>';
    propsPanel.innerHTML = html;
    bindPropsCommon();
    bindPropsSingle(b);
  }

  function bindPropsCommon() {
    const closeBtn = $('#props-close', propsPanel);
    if (closeBtn) closeBtn.addEventListener('click', () => setSelection([]));
    $$('[data-layer]', propsPanel).forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.layer;
        if (act === 'del') deleteSelection();
        else if (act === 'dup') duplicateSelection();
        else layerOp(act);
      });
    });
    $$('[data-align]', propsPanel).forEach((btn) => {
      btn.addEventListener('click', () => alignSelection(btn.dataset.align));
    });
  }

  function bindPropsSingle(b) {
    const nameInput = $('#blk-name', propsPanel);
    if (nameInput) {
      nameInput.addEventListener('input', () => {
        // 只刷新标题标签和列表，不整块重绘块体（否则正在编辑的块会把焦点抢回去）
        b.name = nameInput.value.trim();
        syncNameLabel(b);
        renderBlockList();
        scheduleSave();
      });
    }
    $$('input[data-prop]', propsPanel).forEach((inp) => {
      inp.addEventListener('change', () => {
        const prop = inp.dataset.prop;
        let val = parseFloat(inp.value);
        if (!isFinite(val)) { updateProps(); return; }
        if (prop === 'w') val = Math.max(48, val);
        if (prop === 'h') val = Math.max(30, val);
        const snap = snapshot();
        b[prop] = Math.round(val);
        syncBox(b);
        updateHandles();
        pushUndo(snap);
        scheduleSave();
        updateProps();
      });
    });
    const seg = $('#seg-md', propsPanel);
    if (seg) {
      $$('button', seg).forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.dataset.mode;
          if ((b.mode || 'render') === mode) return;
          if (state.editing === b.id) exitEditing();
          b.mode = mode;
          renderBlock(b);
          scheduleSave();
          updateProps();
        });
      });
    }
    const selLang = $('#sel-lang', propsPanel);
    if (selLang) {
      selLang.addEventListener('change', () => {
        b.lang = selLang.value;
        renderBlock(b);
        scheduleSave();
      });
    }
    $$('[data-table]', propsPanel).forEach((btn) => {
      btn.addEventListener('click', () => tableOp(b, btn.dataset.table));
    });
    const cellSizeInput = $('#cell-size-input', propsPanel);
    if (cellSizeInput) {
      cellSizeInput.addEventListener('change', () => {
        const val = Math.round(clamp(parseFloat(cellSizeInput.value) || 0, 6, 96));
        const snap = snapshot();
        syncCellSizes(b);
        const target = lastCellRC && lastCellRC.blockId === b.id && b.cellSizes[lastCellRC.r] && lastCellRC.c < b.cellSizes[lastCellRC.r].length ? lastCellRC : null;
        if (target) {
          b.cellSizes[target.r][target.c] = cellSizeInput.value.trim() === '' ? 0 : val;
        } else {
          const v = cellSizeInput.value.trim() === '' ? 0 : val;
          b.cellSizes.forEach((row) => { for (let i = 0; i < row.length; i++) row[i] = v; });
        }
        pushUndo(snap);
        renderBlock(b);
        scheduleSave();
        updateProps();
        showToast(target ? '已设置该单元格字号' : '已设置整表字号');
      });
    }
    const alt = $('#img-alt', propsPanel);
    if (alt) {
      alt.addEventListener('input', () => {
        b.alt = alt.value;
        const el = blockEls.get(b.id);
        const img = el && el.querySelector('img');
        if (img) img.alt = b.alt;
        scheduleSave();
      });
    }
  }

  function updatePropsValues() {
    const blocks = selectedBlocks();
    if (blocks.length !== 1) return;
    const b = blocks[0];
    $$('input[data-prop]', propsPanel).forEach((inp) => {
      const prop = inp.dataset.prop;
      if (document.activeElement === inp) return;
      inp.value = Math.round(b[prop]);
    });
  }

  // ============ 上下文菜单 ============
  function closeCtxMenu() {
    if (ctxMenu.hidden) return;
    ctxMenu.hidden = true;
    ctxMenu.innerHTML = '';
    ctxMenu.onclick = null;
  }
  async function showCtxMenu(x, y, kind) {
    const items = [];
    if (kind === 'block') {
      const sel = selectedBlocks();
      const single = sel.length === 1 ? sel[0] : null;
      items.push({ icon: 'copy', label: '复制', kbd: 'Ctrl+C', fn: copySelection });
      if (state.clipboard && state.clipboard.blocks) items.push({ icon: '', label: '粘贴', kbd: 'Ctrl+V', fn: pasteClipboard });
      items.push({ icon: 'copy', label: '复制副本', kbd: 'Ctrl+D', fn: duplicateSelection });
      items.push({ icon: '', label: '标签', fn: openTagDialog });
      if (single && ['text', 'markdown', 'code'].includes(single.type)) {
        items.push({
          label: '修改类型',
          children: [
            { label: '转为纯文本块' + (single.type === 'text' ? '  ✓' : ''), fn: () => convertBlockType(single, 'text') },
            { label: '转为代码块' + (single.type === 'code' ? '  ✓' : ''), fn: () => convertBlockType(single, 'code') },
            { label: '转为Markdown块' + (single.type === 'markdown' ? '  ✓' : ''), fn: () => convertBlockType(single, 'markdown') },
          ],
        });
      }
      const mp = single ? mediaPathOf(single) : '';
      if (mp) {
        items.push({ sep: true });
        items.push({ icon: 'copy', label: '复制文件路径', fn: () => { writeSystemText(mp); showToast('已复制文件路径'); } });
        items.push({ icon: 'folder', label: '打开文件所在位置', fn: () => revealPath(mp) });
      }
      if (single && (single.type === 'code' || single.type === 'markdown' || single.type === 'text')) {
        const label = single.type === 'code' ? '导出为源码文件' : single.type === 'markdown' ? '导出为 .md 文件' : '导出为 .txt 文件';
        items.push({ sep: true });
        items.push({ icon: 'save', label: label, fn: () => exportBlockAsFile(single) });
      }
      if (sel.length >= 2) items.push({ icon: '', label: '全部贴合', fn: packSelectedBlocks });
      if (selectionCanGroup()) items.push({ icon: 'group', label: '组合块', fn: groupSelection });
      if (selectedBlocks().some((b) => b.groupId)) items.push({ icon: 'ungroup', label: '拆分组合', fn: ungroupSelection });
      items.push({ sep: true });
      items.push({ icon: 'front', label: '置于顶层', fn: () => layerOp('front') });
      items.push({ icon: 'back', label: '置于底层', fn: () => layerOp('back') });
      items.push({ sep: true });
      items.push({ icon: 'trash', label: '删除', kbd: 'Delete', fn: deleteSelection, danger: true });
    } else {
      let cl = { text: '', files: [] };
      if (window.ipc) {
        try { cl = JSON.parse(await ipc('clipboardread', '')); } catch (e) { cl = { text: '', files: [] }; }
      }
      if (cl && !Array.isArray(cl.files)) cl.files = [];
      if (cl && typeof cl.text !== 'string') cl.text = '';
      const hasText = !!(cl.text && cl.text.trim());
      const hasFiles = !!(cl.files && cl.files.length);
      if (hasText || hasFiles) {
        items.push({ icon: 'copy', label: '粘贴', kbd: 'Ctrl+V', fn: () => pasteSmartFrom(cl) });
        items.push({
          icon: '', label: '粘贴为…', disabled: !hasText,
          children: [
            { label: '无格式文本', fn: () => insertTextBlockFromText(cl.text) },
            { label: '代码', fn: () => pasteCodeBlock(cl.text) },
            { label: '路径对应的媒体', fn: () => pasteAsMediaFromPath(cl.text) },
            { label: 'Markdown 块', fn: () => pasteMarkdownBlock(cl.text) },
            { label: '表格', fn: () => pasteTableBlock(cl.text) },
          ],
        });
        items.push({ sep: true });
      }
      const curF = currentShowFilter();
      const allF = curF === 'all';
      items.push({
        label: '显示',
        children: [{ label: '全部' + (allF ? '  ✓' : ''), fn: () => setShowFilter('all') }].concat(
          SHOW_TYPES.map(([t, lab]) => ({
            label: lab + (!allF && curF.includes(t) ? '  ✓' : ''),
            fn: () => toggleShowType(t),
          }))
        ),
      });
      items.push({ sep: true });
      items.push({ icon: 'cursor', label: '全选', kbd: 'Ctrl+A', fn: () => { setSelection(state.doc.blocks.map((b) => b.id)); updateProps(); } });
      items.push({ icon: 'fit', label: '缩放到全部内容', kbd: 'Shift+1', fn: fitAll });
    }
    renderCtxMenu(x, y, items);
  }

  function renderCtxMenu(x, y, items) {
    let html = '';
    items.forEach((it, i) => {
      if (it.sep) { html += '<div class="ctx-sep"></div>'; return; }
      if (it.children) {
        html += '<div class="ctx-item has-sub' + (it.disabled ? ' disabled' : '') + '" data-path="' + i + '">' +
          (it.icon ? window.ICONS.svg(it.icon, 15) : '<span style="width:15px"></span>') +
          '<span>' + it.label + '</span><span class="ctx-arrow">&gt;</span>' +
          '<div class="ctx-sub">' + it.children.map((c, j) => '<div class="ctx-item" data-path="' + i + '.' + j + '"><span>' + c.label + '</span></div>').join('') + '</div></div>';
        return;
      }
      html += '<div class="ctx-item' + (it.danger ? ' danger' : '') + (it.disabled ? ' disabled' : '') + '" data-path="' + i + '">' +
        (it.icon ? window.ICONS.svg(it.icon, 15) : '<span style="width:15px"></span>') +
        '<span>' + it.label + '</span>' + (it.kbd ? '<span class="kbd">' + it.kbd + '</span>' : '') + '</div>';
    });
    ctxMenu.innerHTML = html;
    ctxMenu.hidden = false;
    // 子菜单向左弹出，避免超出窗口右边缘
    // 二级菜单：JS 控制展开/收起，并留出 320ms 的“宽容时间” + 与主菜单略微重叠，
    // 鼠标从父项移向子菜单的途中（斜着走、跨过接缝）不会立刻收起
    $$('.has-sub', ctxMenu).forEach((p) => {
      const sub = p.querySelector('.ctx-sub');
      if (!sub) return;
      let closeTimer = 0;
      const openSub = () => {
        clearTimeout(closeTimer);
        $$('.has-sub.open', ctxMenu).forEach((o) => { if (o !== p) o.classList.remove('open'); });
        p.classList.add('open');
        sub.style.left = '';
        sub.style.right = '';
        sub.style.top = '';
        sub.style.bottom = '';
        let r = sub.getBoundingClientRect();
        // 右侧放不下时翻到主菜单左边显示
        if (r.right > window.innerWidth - 6) {
          sub.style.left = 'auto';
          sub.style.right = 'calc(100% - 2px)';
          r = sub.getBoundingClientRect();
        }
        // 底部放不下时往上贴
        if (r.bottom > window.innerHeight - 6) {
          sub.style.top = 'auto';
          sub.style.bottom = '-6px';
        }
      };
      const scheduleClose = () => {
        clearTimeout(closeTimer);
        closeTimer = setTimeout(() => {
          if (!p.isConnected) return;
          p.classList.remove('open');
        }, 320);
      };
      p.addEventListener('pointerenter', openSub);
      p.addEventListener('pointerleave', scheduleClose);
      sub.addEventListener('pointerenter', () => clearTimeout(closeTimer));
    });
    const mw = ctxMenu.offsetWidth, mh = ctxMenu.offsetHeight;
    ctxMenu.style.left = Math.max(4, Math.min(x, window.innerWidth - mw - 8)) + 'px';
    ctxMenu.style.top = Math.max(4, Math.min(y, window.innerHeight - mh - 8)) + 'px';
    ctxMenu.onclick = (ev) => {
      const el = ev.target.closest('.ctx-item');
      if (!el || el.classList.contains('disabled')) return;
      const path = String(el.dataset.path || '').split('.').filter((s) => s !== '');
      if (!path.length) return;
      let node = items;
      let it = null;
      for (const p of path) {
        it = node[+p];
        if (!it) return;
        node = it.children || [];
      }
      if (!it || !it.fn) return;
      closeCtxMenu();
      it.fn();
    };
  }

  // ============ 块组合 ============
  // 全部贴合：把选中的多个块（组合块按整组算一个单元）按原顺序流式排布，
  // 彼此紧贴、无缝隙不重叠，整体锚定在原包围框左上角，行宽沿用原包围框宽度
  function packSelectedBlocks() {
    const sel = selectedBlocks();
    if (sel.length < 2) return;
    // 拆成单元：组合块整组一个单元，普通块各自一个单元
    const units = [];
    const seenGroups = new Set();
    for (const b of sel) {
      if (b.groupId) {
        if (seenGroups.has(b.groupId)) continue;
        seenGroups.add(b.groupId);
        const members = groupMembers(b.groupId);
        if (!members.length) continue;
        let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
        for (const m of members) {
          x1 = Math.min(x1, m.x); y1 = Math.min(y1, m.y);
          x2 = Math.max(x2, m.x + m.w); y2 = Math.max(y2, m.y + m.h);
        }
        units.push({ members, x: x1, y: y1, ox: x1, oy: y1, w: x2 - x1, h: y2 - y1 });
      } else {
        units.push({ members: [b], x: b.x, y: b.y, ox: b.x, oy: b.y, w: b.w, h: b.h });
      }
    }
    if (units.length < 2) { showToast('请至少选择两个独立的块或组合'); return; }
    const snap = snapshot();
    // 最小调整度优先：以最靠中心（包围框中心）的单元为锚点原地不动，
    // 其余单元按“离已贴合群体最近”的顺序逐个并入，在已贴合单元的四条边上
    // 找不重叠且位移最小的贴靠位置
    let cx0 = 0, cy0 = 0;
    for (const u of units) { cx0 += u.x + u.w / 2; cy0 += u.y + u.h / 2; }
    cx0 /= units.length; cy0 /= units.length;
    let anchor = units[0];
    let bestD = Infinity;
    for (const u of units) {
      const d = Math.abs(u.x + u.w / 2 - cx0) + Math.abs(u.y + u.h / 2 - cy0);
      if (d < bestD) { bestD = d; anchor = u; }
    }
    const placed = [anchor];
    const rest = units.filter((u) => u !== anchor);
    const overlap = (a, b) => a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5 && a.y < b.y + b.h - 0.5 && a.y + a.h > b.y + 0.5;
    // 真正“贴边”：要么左右边贴着且纵向有重叠，要么上下边贴着且横向有重叠
    const touching = (a, b) => {
      const yOv = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      const xOv = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const adjX = Math.abs(a.x - (b.x + b.w)) <= 0.5 || Math.abs(b.x - (a.x + a.w)) <= 0.5;
      const adjY = Math.abs(a.y - (b.y + b.h)) <= 0.5 || Math.abs(b.y - (a.y + a.h)) <= 0.5;
      return (adjX && yOv > 0.5) || (adjY && xOv > 0.5);
    };
    const rectOf = (u, x, y) => ({ x: x, y: y, w: u.w, h: u.h });
    const distTo = (u, p) => {
      const dx = Math.max(p.x - (u.x + u.w), u.x - (p.x + p.w), 0);
      const dy = Math.max(p.y - (u.y + u.h), u.y - (p.y + p.h), 0);
      return dx + dy;
    };
    while (rest.length) {
      // 取离已贴合群体最近的单元
      let pickIdx = 0, pickD = Infinity;
      for (let k = 0; k < rest.length; k++) {
        let d = Infinity;
        for (const p of placed) d = Math.min(d, distTo(rest[k], p));
        if (d < pickD) { pickD = d; pickIdx = k; }
      }
      const u = rest.splice(pickIdx, 1)[0];
      let best = null;
      const tryCand = (nx, ny) => {
        const r = rectOf(u, nx, ny);
        let contact = false;
        for (const p of placed) {
          if (overlap(r, p)) return;
          if (touching(r, p)) contact = true;
        }
        // 必须真的和已贴合群体贴边，不能只是“不重叠”地悬空在远处
        if (!contact) return;
        const cost = Math.abs(nx - u.x) + Math.abs(ny - u.y);
        if (!best || cost < best.cost) best = { x: nx, y: ny, cost: cost };
      };
      for (const p of placed) {
        // 贴右边：x 固定，y 取原 y / 对齐 p 顶 / 对齐 p 底
        for (const y of [u.y, p.y, p.y + p.h - u.h]) tryCand(p.x + p.w, y);
        // 贴左边
        for (const y of [u.y, p.y, p.y + p.h - u.h]) tryCand(p.x - u.w, y);
        // 贴下边：y 固定，x 取原 x / 对齐 p 左 / 对齐 p 右
        for (const x of [u.x, p.x, p.x + p.w - u.w]) tryCand(x, p.y + p.h);
        // 贴上边
        for (const x of [u.x, p.x, p.x + p.w - u.w]) tryCand(x, p.y - u.h);
      }
      if (!best) {
        // 兜底：放到最右侧单元右边，尽量保持原 y
        let maxR = -Infinity, ry = u.y;
        for (const p of placed) {
          if (p.x + p.w > maxR) { maxR = p.x + p.w; ry = p.y; }
        }
        best = { x: maxR, y: ry, cost: 0 };
      }
      u.x = Math.round(best.x);
      u.y = Math.round(best.y);
      placed.push(u);
    }
    for (const u of units) {
      const dx = Math.round(u.x - u.ox);
      const dy = Math.round(u.y - u.oy);
      if (!dx && !dy) continue;
      for (const m of u.members) {
        m.x += dx;
        m.y += dy;
        const el = blockEls.get(m.id);
        if (el) { el.style.left = m.x + 'px'; el.style.top = m.y + 'px'; }
        syncNameLabel(m);
      }
    }
    pushUndo(snap);
    scheduleSave();
    updateHandles();
    renderConnectors();
    updatePropsValues();
    showToast('已贴合 ' + sel.length + ' 个块');
  }

  function groupMembers(groupId) {
    return state.doc.blocks.filter((b) => b.groupId === groupId);
  }
  function blocksAdjacent(a, b) {
    const TOL = 2;
    const xOverlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const yOverlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    const touchV = Math.abs(a.x + a.w - b.x) <= TOL || Math.abs(b.x + b.w - a.x) <= TOL;
    const touchH = Math.abs(a.y + a.h - b.y) <= TOL || Math.abs(b.y + b.h - a.y) <= TOL;
    if (touchV && yOverlap > 0) return true;
    if (touchH && xOverlap > 0) return true;
    return false;
  }
  function selectionCanGroup() {
    const blocks = selectedBlocks();
    if (blocks.length < 2) return false;
    const gids = new Set(blocks.map((b) => b.groupId || ''));
    if (gids.size === 1 && !gids.has('')) return false;
    for (const b of blocks) {
      let ok = false;
      for (const o of blocks) {
        if (o !== b && blocksAdjacent(b, o)) { ok = true; break; }
      }
      if (!ok) return false;
    }
    return true;
  }
  async function groupSelection() {
    let blocks = selectedBlocks();
    if (blocks.length < 2) return;
    const include = new Set(blocks.map((b) => b.id));
    for (const b of blocks) if (b.groupId) for (const m of groupMembers(b.groupId)) include.add(m.id);
    blocks = state.doc.blocks.filter((b) => include.has(b.id));
    if (blocks.length < 2) return;
    const idSet = new Set(blocks.map((b) => b.id));
    const conns0 = state.doc.connectors || [];
    const internal = conns0.filter((c) => {
      const a = refOwnerIds(c.a.ref), b2 = refOwnerIds(c.b.ref);
      return a.length && b2.length && a.every((i) => idSet.has(i)) && b2.every((i) => idSet.has(i));
    });
    if (internal.length) {
      const ok = await confirmDialog({
        title: '组合块',
        message: '选中的块有流程梳理块连接，是否继续组合，这将会断开连接的流程',
        okLabel: '继续',
        cancelLabel: '取消',
      });
      if (!ok) return;
    }
    // 重新取一次选中（等待弹窗期间状态没变，但保险起见）
    const snap = snapshot();
    const gid = newId('g');
    // 外部连接线改挂到整组前，先记下锚点的当前世界坐标
    const retarget = [];
    for (const c of conns0) {
      if (internal.includes(c)) continue;
      for (const key of ['a', 'b']) {
        const end = c[key];
        const owners = refOwnerIds(end.ref);
        if (!owners.length) continue;
        if (owners.every((i) => idSet.has(i))) {
          const r = resolveRefRect(end.ref);
          if (r) retarget.push({ end, p: anchorPoint(r, end.side, end.t) });
        }
      }
    }
    for (const b of blocks) b.groupId = gid;
    state.doc.connectors = conns0.filter((c) => !internal.includes(c));
    for (const item of retarget) {
      const gr = resolveRefRect(gid);
      if (!gr) continue;
      const pr = projectToRect(gr, item.p.x, item.p.y);
      item.end.ref = gid;
      item.end.side = pr.side;
      item.end.t = Math.round(pr.t * 1000) / 1000;
    }
    pushUndo(snap);
    scheduleSave();
    setSelection(blocks.map((b) => b.id));
    renderConnectors();
    updateProps();
    showToast('已组合为整体块');
  }
  async function ungroupSelection() {
    const blocks = selectedBlocks();
    const gids = new Set(blocks.map((b) => b.groupId).filter(Boolean));
    if (!gids.size) return;
    // 组合块上挂着流程连接线时，拆分前先确认
    const hasConn = (state.doc.connectors || []).some((c) => gids.has(c.a.ref) || gids.has(c.b.ref));
    if (hasConn) {
      const ok = await confirmDialog({
        title: '拆分组合',
        message: '该组合块有流程梳理块连接，是否继续拆分，这将会把连接改挂到组内的块上',
        okLabel: '继续',
        cancelLabel: '取消',
      });
      if (!ok) return;
    }
    const snap = snapshot();
    for (const gid of gids) {
      const members = groupMembers(gid);
      if (!members.length) continue;
      const gr = resolveRefRect(gid);
      for (const c of state.doc.connectors || []) {
        for (const key of ['a', 'b']) {
          const end = c[key];
          if (end.ref !== gid) continue;
          const p = gr ? anchorPoint(gr, end.side, end.t) : null;
          let best = members[0];
          let bestD = Infinity;
          for (const m of members) {
            const d = p ? Math.hypot(m.x + m.w / 2 - p.x, m.y + m.h / 2 - p.y) : 0;
            if (d < bestD) { bestD = d; best = m; }
          }
          if (p) {
            const pr = projectToRect({ x: best.x, y: best.y, w: best.w, h: best.h }, p.x, p.y);
            end.ref = best.id;
            end.side = pr.side;
            end.t = Math.round(pr.t * 1000) / 1000;
          }
        }
      }
      for (const m of members) delete m.groupId;
    }
    pushUndo(snap);
    scheduleSave();
    setSelection(blocks.map((b) => b.id));
    renderConnectors();
    updateProps();
    showToast('已拆分组合');
  }

  // ============ 对话框 ============
  let modalCancel = null;
  function openOverlay(html, sheet) {
    overlay.innerHTML = html;
    overlay.hidden = false;
    overlayOpen = true;
    overlay.classList.toggle('sheet-mode', !!sheet);
  }
  function closeOverlay() {
    if (modalCancel) {
      const f = modalCancel;
      modalCancel = null;
      f();
    }
    overlay.hidden = true;
    overlay.innerHTML = '';
    overlay.classList.remove('sheet-mode');
    overlayOpen = false;
  }
  function confirmDialog(opts) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (v) => {
        if (settled) return;
        settled = true;
        modalCancel = null;
        closeOverlay();
        resolve(v);
      };
      modalCancel = () => finish(false);
      const html = '<div class="dialog dialog-sm" role="alertdialog"><h2>' + escHtml(opts.title || '确认') + '</h2>' +
        '<p class="dialog-sub">' + escHtml(opts.message || '') + '</p>' +
        '<div class="dialog-actions"><button class="btn tonal" id="cf-cancel">' + escHtml(opts.cancelLabel || '取消') + '</button>' +
        '<button class="btn" id="cf-ok">' + escHtml(opts.okLabel || '继续') + '</button></div></div>';
      openOverlay(html);
      $('#cf-cancel').addEventListener('click', () => finish(false));
      $('#cf-ok').addEventListener('click', () => finish(true));
    });
  }

  const FONT_PRESETS = {
    zh: ['系统默认', 'Microsoft YaHei', 'DengXian', 'SimHei', 'SimSun', 'KaiTi', 'FangSong', 'Source Han Sans SC', 'Noto Sans SC', 'HarmonyOS Sans SC', 'MiSans'],
    en: ['系统默认', 'Segoe UI', 'Inter', 'Roboto', 'Arial', 'Helvetica Neue', 'Verdana', 'Tahoma', 'Georgia', 'Cambria'],
    code: ['系统默认', 'Cascadia Code', 'Cascadia Mono', 'Consolas', 'Courier New', 'JetBrains Mono', 'Fira Code', 'Source Code Pro', 'Lucida Console', 'Menlo'],
  };

  function fontField(label, id, value, listId, type) {
    return '<label class="field">' + label + '<input id="' + id + '" type="' + (type || 'text') + '" value="' + escHtml(value) + '"' + (listId ? ' list="' + listId + '"' : '') + '></label>';
  }

  function openFontsDialog() {
    const s = state.doc.settings;
    const groups = [
      { key: 'body', title: '正文', note: '文本块与 Markdown 渲染正文' },
      { key: 'title', title: '标题', note: '文本块标题与 Markdown 各级标题' },
      { key: 'code', title: '代码', note: 'Markdown 源码模式与代码块' },
    ];
    let html = '<aside class="sheet" role="dialog" aria-label="字体设置">';
    html += '<div class="sheet-head"><h2>字体</h2><button class="icon-btn" id="sheet-close" data-icon="close" aria-label="关闭"></button></div>';
    html += '<p class="sheet-sub">分别指定正文、标题和代码的字体与字号。可以从列表里选，也可以直接输入系统里已安装的字体名称。修改立即生效并自动保存。</p>';
    html += '<datalist id="dl-zh">' + FONT_PRESETS.zh.map((f) => '<option value="' + f + '">').join('') + '</datalist>';
    html += '<datalist id="dl-en">' + FONT_PRESETS.en.map((f) => '<option value="' + f + '">').join('') + '</datalist>';
    html += '<datalist id="dl-code">' + FONT_PRESETS.code.map((f) => '<option value="' + f + '">').join('') + '</datalist>';
    for (const g of groups) {
      const f = s.fonts[g.key];
      html += '<div class="font-group"><h3>' + g.title + ' <span style="font-weight:400;opacity:.7">· ' + g.note + '</span></h3>';
      html += '<div class="field-row">' + fontField('中文字体', 'f-' + g.key + '-zh', f.zh, 'dl-zh') + fontField('英文字体', 'f-' + g.key + '-en', f.en, g.key === 'code' ? 'dl-code' : 'dl-en') + '</div>';
      if (g.key === 'body') {
        html += '<div class="field-row">' + fontField('字号 (px)', 'f-' + g.key + '-size', s.sizes[g.key], '', 'number') + fontField('行高', 'f-line-height', s.lineHeight, '', 'number') + '</div>';
      } else {
        html += '<div class="field-row">' + fontField('字号 (px)', 'f-' + g.key + '-size', s.sizes[g.key], '', 'number') + '<span></span></div>';
      }
      html += '</div>';
    }
    html += '<div class="sheet-foot"><button class="btn tonal" id="font-reset">恢复默认</button></div>';
    html += '</aside>';
    openOverlay(html, true);
    mountIcons();

    const readForm = () => ({
      fonts: {
        body: { zh: $('#f-body-zh').value.trim(), en: $('#f-body-en').value.trim() },
        title: { zh: $('#f-title-zh').value.trim(), en: $('#f-title-en').value.trim() },
        code: { zh: $('#f-code-zh').value.trim(), en: $('#f-code-en').value.trim() },
      },
      sizes: {
        body: clamp(parseFloat($('#f-body-size').value) || 15, 9, 72),
        title: clamp(parseFloat($('#f-title-size').value) || 21, 9, 96),
        code: clamp(parseFloat($('#f-code-size').value) || 13, 8, 72),
      },
      lineHeight: clamp(parseFloat($('#f-line-height').value) || 1.6, 1.0, 3.0),
    });
    const apply = () => {
      // 只覆盖字体相关字段，其它设置（网格、保存提醒、自启、列表排序/过滤等）原样保留
      state.doc.settings = Object.assign(defaultSettings(), state.doc.settings, readForm());
      applySettings();
      scheduleSave();
    };
    $$('input', overlay).forEach((inp) => {
      inp.addEventListener('input', apply);
      inp.addEventListener('change', apply);
    });
    $('#sheet-close').addEventListener('click', closeOverlay);
    $('#font-reset').addEventListener('click', () => {
      $('#f-body-zh').value = ''; $('#f-body-en').value = ''; $('#f-body-size').value = 15;
      $('#f-title-zh').value = ''; $('#f-title-en').value = ''; $('#f-title-size').value = 21;
      $('#f-code-zh').value = ''; $('#f-code-en').value = ''; $('#f-code-size').value = 13;
      $('#f-line-height').value = 1.6;
      apply();
    });
  }

  // 设置面板（左下角设置按钮打开）：网格、保存提醒、开机自启等非字体设置
  function openSettingsDialog() {
    const s = state.doc.settings;
    const row = (id, checked, label, note) =>
      '<label class="setting-row"><input type="checkbox" id="' + id + '"' + (checked ? ' checked' : '') + '>' +
      '<span class="setting-text"><span class="setting-title">' + label + '</span>' +
      (note ? '<span class="setting-note">' + note + '</span>' : '') + '</span></label>';
    let html = '<aside class="sheet" role="dialog" aria-label="设置">';
    html += '<div class="sheet-head"><h2>设置</h2><button class="icon-btn" id="sheet-close" data-icon="close" aria-label="关闭"></button></div>';
    html += '<p class="sheet-sub">这里的改动立即生效并自动保存。</p>';
    html += '<div class="font-group">';
    html += row('s-grid', s.grid, '显示点阵网格');
    html += row('s-snap', s.snapGrid, '拖动时吸附网格');
    html += '</div><div class="font-group">';
    html += row('s-close-prompt', s.closePrompt !== false, '关闭时提示保存未保存的修改', '关闭后从托盘退出时直接保存并退出');
    html += row('s-autostart', s.autoStart, '开机自启', '开机后自动最小化到托盘，不显示主窗口');
    html += '</div><div class="font-group">';
    html += '<div class="setting-text" style="padding:4px 6px 10px"><span class="setting-title">图片资源</span>' +
      '<span class="setting-note">把所有没放在 KerNote.File 目录下的图片复制一份进去，并同步改写文档里的路径。</span></div>';
    html += '<div style="padding:0 6px 6px"><button class="btn tonal" id="s-import-all">一键转存所有图片</button></div>';
    html += '</div></aside>';
    openOverlay(html, true);
    mountIcons();
    const apply = () => {
      state.doc.settings = Object.assign(defaultSettings(), state.doc.settings, {
        grid: $('#s-grid').checked,
        snapGrid: $('#s-snap').checked,
        closePrompt: $('#s-close-prompt').checked,
        autoStart: $('#s-autostart').checked,
      });
      applySettings();
      scheduleSave();
    };
    $$('input[type="checkbox"]', overlay).forEach((cb) => {
      cb.addEventListener('change', () => {
        apply();
        if (cb.id === 's-autostart') {
          if (!window.ipc) { showToast('仅桌面端支持开机自启'); return; }
          ipc('setautostart', cb.checked ? '1' : '0')
            .then(() => showToast(cb.checked ? '已开启开机自启：开机后挂在托盘' : '已关闭开机自启'))
            .catch((e) => showToast('设置开机自启失败：' + ((e && e.message) || '未知原因')));
        }
      });
    });
    $('#sheet-close').addEventListener('click', closeOverlay);
    const importBtn = $('#s-import-all');
    if (importBtn) {
      importBtn.addEventListener('click', async () => {
        if (!window.ipc) { showToast('仅桌面端支持转存'); return; }
        const inFileDir = (pth) => String(pth || '').split(String.fromCharCode(92)).join('/').toLowerCase().includes('/kernote.file/');
        const assets = state.doc.assets || {};
        const targets = [];
        for (const id of Object.keys(assets)) {
          const a = assets[id];
          if (!a || !a.path) continue;
          if (inFileDir(a.path)) continue;
          targets.push(a);
        }
        if (!targets.length) { showToast('没有需要转存的图片'); return; }
        importBtn.disabled = true;
        const oldLabel = importBtn.textContent;
        importBtn.textContent = '转存中…';
        let moved = 0;
        let failed = 0;
        for (const a of targets) {
          try {
            const np = await ipc('importasset', docDir() + '\n' + a.path);
            if (np && inFileDir(np)) {
              a.path = np;
              a.name = baseName(np);
              moved++;
            } else {
              failed++;
            }
          } catch (e) { failed++; }
        }
        importBtn.disabled = false;
        importBtn.textContent = oldLabel;
        if (moved > 0) {
          assetVer = Date.now();
          scheduleSave();
          fullRender();
          updateProps();
        }
        showToast(moved ? ('已转存 ' + moved + ' 张图片到 KerNote.File' + (failed ? '，' + failed + ' 张失败（原文件可能已不存在）' : '')) : '转存失败：原文件可能已不存在');
      });
    }
  }

  function extractAccentFromImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const S = 64;
          const cv = document.createElement('canvas');
          cv.width = S;
          cv.height = S;
          const ctx = cv.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, S, S);
          const d = ctx.getImageData(0, 0, S, S).data;
          const buckets = new Map();
          for (let i = 0; i < d.length; i += 4) {
            const hsl = rgbToHsl(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255);
            const w = hsl.s * (1 - Math.abs(hsl.l - 0.5)) + 0.01;
            const key = Math.round(hsl.h / 15) % 24;
            const cur = buckets.get(key) || { w: 0, h: 0, s: 0, l: 0 };
            cur.w += w; cur.h += hsl.h * w; cur.s += hsl.s * w; cur.l += hsl.l * w;
            buckets.set(key, cur);
          }
          let best = null;
          for (const v of buckets.values()) {
            if (!best || v.w > best.w) best = v;
          }
          if (!best || best.w <= 0) { reject(new Error('无法分析壁纸颜色')); return; }
          const h = best.h / best.w;
          const s = best.s / best.w;
          const l = best.l / best.w;
          const out = hslToHex(h, clamp(s * 1.15 + 0.08, 0.25, 0.62), clamp(l <= 0.5 ? 0.42 : 0.48, 0.32, 0.56));
          resolve(out);
        } catch (e) { reject(e); }
      };
      img.onerror = () => reject(new Error('无法加载壁纸'));
      img.src = dataUrl;
    });
  }

  function openThemeDialog() {
    if (!state.doc.settings.theme) state.doc.settings.theme = { mode: 'auto', accent: '', typeColors: {} };
    const t = state.doc.settings.theme;
    if (!t.typeColors) t.typeColors = {};
    const types = [['text', '文本'], ['markdown', 'Markdown'], ['code', '代码'], ['image', '图片'], ['video', '视频'], ['table', '表格'], ['rich', '混排']];
    let html = '<aside class="sheet" role="dialog" aria-label="外观设置">';
    html += '<div class="sheet-head"><h2>外观</h2><button class="icon-btn" id="sheet-close" data-icon="close" aria-label="关闭"></button></div>';
    html += '<p class="sheet-sub">主题模式、强调色，以及各类型块的背景色。块背景色留空即跟随主题。修改立即生效并自动保存。</p>';
    html += '<div class="font-group"><h3>主题模式</h3><div class="seg" id="seg-theme">' +
      [['auto', '跟随系统'], ['light', '亮色'], ['dark', '暗色']].map(([m, lab]) => '<button data-theme-mode="' + m + '" class="' + ((t.mode || 'auto') === m ? 'on' : '') + '">' + lab + '</button>').join('') + '</div></div>';
    html += '<div class="font-group"><h3>强调色</h3><div class="accent-row">' +
      '<input type="color" id="accent-color" value="' + (t.accent || '#3A5F8A') + '">' +
      '<input id="accent-hex" placeholder="默认（不自定义）" value="' + escHtml(t.accent || '') + '">' +
      '<button class="chip-btn" id="accent-wallpaper">壁纸取色</button>' +
      '<button class="chip-btn" id="accent-reset">恢复默认</button></div></div>';
    html += '<div class="font-group"><h3>块背景色（默认跟随主题）</h3>';
    for (const [k, lab] of types) {
      html += '<div class="appearance-row"><span class="appearance-label">' + lab + '</span>' +
        '<input type="color" data-type-color="' + k + '" value="' + (t.typeColors[k] || defaultBlockBgColor()) + '">' +
        '<button class="chip-btn" data-type-reset="' + k + '">恢复默认</button></div>';
    }
    html += '</div><div class="sheet-foot"></div></aside>';
    openOverlay(html, true);
    mountIcons();
    const setAccent = (hex) => {
      t.accent = hex || '';
      const hexInp = $('#accent-hex');
      if (hexInp) hexInp.value = t.accent;
      const colInp = $('#accent-color');
      if (colInp && t.accent) colInp.value = t.accent;
      applyTheme();
      scheduleSave();
    };
    $$('#seg-theme button', overlay).forEach((btn) => {
      btn.addEventListener('click', () => {
        t.mode = btn.dataset.themeMode;
        $$('#seg-theme button', overlay).forEach((b) => b.classList.toggle('on', b === btn));
        applyTheme();
        $$('[data-type-color]', overlay).forEach((inp) => {
          const k = inp.dataset.typeColor;
          if (!t.typeColors[k]) inp.value = defaultBlockBgColor();
        });
        scheduleSave();
      });
    });
    $('#accent-color').addEventListener('input', () => { setAccent($('#accent-color').value); });
    $('#accent-hex').addEventListener('change', () => {
      const v = $('#accent-hex').value.trim();
      if (!v) { setAccent(''); return; }
      const m = /^#?([0-9a-fA-F]{6})$/.exec(v);
      if (!m) { showToast('请输入 6 位十六进制颜色，如 #3A5F8A'); $('#accent-hex').value = t.accent || ''; return; }
      setAccent('#' + m[1].toLowerCase());
    });
    $('#accent-reset').addEventListener('click', () => {
      setAccent('');
      const colInp = $('#accent-color');
      if (colInp) colInp.value = '#3A5F8A';
    });
    $('#accent-wallpaper').addEventListener('click', async () => {
      const btn = $('#accent-wallpaper');
      if (!window.ipc) { showToast('仅桌面端支持壁纸取色'); return; }
      const old = btn.textContent;
      btn.textContent = '取色中…';
      btn.disabled = true;
      try {
        const url = await ipc('wallpaper');
        const hex = await extractAccentFromImage(url);
        setAccent(hex);
        showToast('已从壁纸取色：' + hex);
      } catch (e) {
        showToast('取色失败：' + ((e && e.message) || '未知原因'));
      } finally {
        btn.textContent = old;
        btn.disabled = false;
      }
    });
    $$('[data-type-color]', overlay).forEach((inp) => {
      inp.addEventListener('input', () => {
        t.typeColors[inp.dataset.typeColor] = inp.value;
        applyTypeColors();
        scheduleSave();
      });
    });
    $$('[data-type-reset]', overlay).forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.typeReset;
        delete t.typeColors[k];
        const inp = overlay.querySelector('[data-type-color="' + k + '"]');
        if (inp) inp.value = defaultBlockBgColor();
        applyTypeColors();
        scheduleSave();
      });
    });
    $('#sheet-close').addEventListener('click', closeOverlay);
  }

  function openShortcutsDialog() {
    let snapTemp = snapshot();
    let recording = null;

    function stopRecord() {
      if (recording) {
        recording = null;
        window.removeEventListener('keydown', captureKey, true);
      }
    }

    function render() {
      const sc = state.doc.settings.shortcuts || {};
      let html = '<aside class="sheet" role="dialog" aria-label="快捷键设置">' +
        '<div class="sheet-head"><h2>快捷键</h2><button class="icon-btn" id="sheet-close" data-icon="close" aria-label="关闭"></button></div>' +
        '<p class="sheet-sub">点击右侧按钮后按下新的按键组合，Esc 取消。组合键不能重复，修改立即生效并保存。</p>' +
        '<table class="kbd-table"><tbody>';
      for (const a of ACTION_DEFS) {
        html += '<tr><td>' + a.label + '</td><td><button class="shortcut-btn" data-action="' + a.key + '">' +
          (recording === a.key ? '按下按键…' : (sc[a.key] ? escHtml(sc[a.key]) : '未设置')) + '</button></td></tr>';
      }
      html += '</tbody></table>';
      html += '<p class="sheet-sub" style="margin:14px 0 0">固定操作：空格 + 拖动 / Ctrl + 拖动 / 中键拖动平移画布；左键拖空白处框选；Ctrl + 滚轮缩放；Alt + 滚轮强制滚动画布；Shift + 滚轮横向滚动；Alt + Shift + 滚轮强制横向滚动；双击空白处新建文本块。</p>';
      html += '<div class="sheet-foot"><button class="btn tonal" id="sc-reset">恢复默认</button></div></aside>';
      openOverlay(html, true);
      mountIcons();
      $$('.shortcut-btn', overlay).forEach((btn) => {
        btn.addEventListener('click', () => startRecord(btn.dataset.action));
      });
      $('#sheet-close').addEventListener('click', () => { stopRecord(); closeOverlay(); });
      $('#sc-reset').addEventListener('click', () => {
        stopRecord();
        state.doc.settings.shortcuts = defaultShortcuts();
        pushUndo(snapTemp);
        snapTemp = snapshot();
        scheduleSave();
        render();
        showToast('已恢复默认快捷键');
      });
    }

    function startRecord(action) {
      recording = action;
      render();
      window.addEventListener('keydown', captureKey, true);
    }

    function captureKey(e) {
      if (!recording || !overlay.querySelector('.shortcut-btn')) { stopRecord(); return; }
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (e.key === 'Escape') { stopRecord(); render(); return; }
      if (MODIFIER_KEYS.includes(e.key)) return;
      const combo = comboFromEvent(e);
      if (!combo) return;
      const hasMod = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey;
      const kN = keyNameFromEvent(e);
      const canAlone = /^F\d+$/.test(kN) || ['Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown'].includes(kN);
      if (!hasMod && !canAlone) { showToast('组合键需要包含 Ctrl、Alt 或 Shift'); return; }
      const sc = state.doc.settings.shortcuts || {};
      const clash = ACTION_DEFS.find((a) => a.key !== recording && sc[a.key] === combo);
      if (clash) { showToast('与「' + clash.label + '」重复，未修改'); return; }
      const action = recording;
      stopRecord();
      state.doc.settings.shortcuts[action] = combo;
      pushUndo(snapTemp);
      snapTemp = snapshot();
      scheduleSave();
      showToast('已设置：' + combo);
      render();
    }

    render();
  }

  function toggleSelectedMdMode() {
    const blocks = selectedBlocks().filter((b) => b.type === 'markdown');
    if (!blocks.length) return;
    for (const b of blocks) {
      if (state.editing === b.id) exitEditing();
      b.mode = (b.mode || 'render') === 'render' ? 'source' : 'render';
      renderBlock(b);
    }
    updateProps();
    scheduleSave();
  }

  // ============ .knf 保存 / 加载 ============
  // 标签数据规整：过滤非法/名为“无标签”的标签，统一颜色
  function normalizeTags() {
    if (!Array.isArray(state.doc.tags)) state.doc.tags = [];
    state.doc.tags = state.doc.tags
      .filter((t) => t && typeof t.name === 'string' && t.name.trim() && t.name.trim() !== '无标签')
      .map((t) => ({ name: t.name.trim(), color: typeof t.color === 'string' && t.color ? t.color : '#3A5F8A' }));
    for (const b of state.doc.blocks) {
      if (Array.isArray(b.tags)) b.tags = b.tags.filter((n) => typeof n === 'string' && n && n !== '无标签');
      else delete b.tags;
    }
  }
  function normalizeDoc() {
    normalizeTags();
    const ids = new Set();
    for (const b of state.doc.blocks) {
      if (!b.id || ids.has(b.id)) b.id = newId('b');
      ids.add(b.id);
      if (typeof b.x !== 'number') b.x = 0;
      if (typeof b.y !== 'number') b.y = 0;
      if (typeof b.w !== 'number' || b.w < 1) b.w = 240;
      if (typeof b.h !== 'number' || b.h < 1) b.h = 120;
      if (typeof b.z !== 'number') b.z = 1;
      if (b.type === 'markdown' && !b.mode) b.mode = 'render';
      if (b.type === 'table') {
        if (!Array.isArray(b.rows) || !b.rows.length) b.rows = [['列 1', '列 2', '列 3'], ['', '', '']];
        if (typeof b.header !== 'boolean') b.header = true;
      }
      if (b.type === 'image' || b.type === 'video') { if (b.alt == null) b.alt = ''; }
      if (b.type === 'rich' && (!Array.isArray(b.items) || !b.items.length)) {
        b.items = [{ id: newId('it'), type: 'text', text: '' }];
      }
    }
    if (Array.isArray(state.doc.connectors)) {
      state.doc.connectors = state.doc.connectors.filter((c) => c && c.a && c.b);
      for (const c of state.doc.connectors) {
        if (!c.id) c.id = newId('c');
        if (!c.color) c.color = CONN_COLORS[1];
        if (!c.width) c.width = 2;
      }
    }
  }

  async function saveKnf() {
    if (!window.ipc) { showToast('仅桌面端支持导出为 .knf'); return false; }
    try {
      const suggested = String(state.doc.title || '未命名画布').replace(/[\\/:*?"<>|]/g, '_');
      const path = await ipc('dlgsave', suggested);
      if (!path) return false;
      state.doc.view = { x: state.view.x, y: state.view.y, scale: state.view.scale };
      await ipc('writeknf', path + '\n' + JSON.stringify(state.doc));
      state.docPath = path;
      state.fileDirty = false;
      showToast('已导出：' + path);
      return true;
    } catch (e) {
      showToast('导出失败：' + ((e && e.message) || '未知原因'));
      return false;
    }
  }

  async function loadKnf() {
    if (!window.ipc) { showToast('仅桌面端支持加载 .knf'); return; }
    try {
      const path = await ipc('dlgopen', '');
      if (!path) return;
      const text = await ipc('readknf', path);
      const data = JSON.parse(text);
      state.docPath = path;
      if (!data || !Array.isArray(data.blocks)) throw new Error('文件格式不正确');
      state.doc.title = typeof data.title === 'string' && data.title ? data.title : '未命名画布';
      state.doc.blocks = data.blocks;
      state.doc.assets = data.assets && typeof data.assets === 'object' ? data.assets : {};
      state.doc.connectors = Array.isArray(data.connectors) ? data.connectors : [];
      state.doc.tags = Array.isArray(data.tags) ? data.tags : [];
      state.doc.settings = mergeSettings(data.settings);
      if (data.view && isFinite(data.view.x) && isFinite(data.view.y)) {
        state.view = { x: +data.view.x || 0, y: +data.view.y || 0, scale: clamp(+data.view.scale || 1, 0.1, 4) };
      }
      state.selection = new Set();
      state.selectedConnector = null;
      state.editing = null;
      state.undo = [];
      state.redo = [];
      state.connectMode = false;
      normalizeDoc();
      syncTitleUI();
      if (window.ipc) ipc('title', state.doc.title).catch(() => {});
      applySettings();
      applyView();
      fullRender();
      updateProps();
      updateStatus();
      updateHistoryButtons();
      scheduleSave();
      state.fileDirty = false;
      showToast('已加载：' + path);
    } catch (e) {
      showToast('加载失败：' + ((e && e.message) || '未知原因'));
    }
  }

  // ============ 键盘 ============
  function isEditingTarget(t) {
    if (!t || !t.closest) return false;
    if (t.closest('textarea')) return true;
    if (t.isContentEditable) return true;
    if (t.closest('input, select')) return true;
    return false;
  }

  const MODIFIER_KEYS = ['Control', 'Shift', 'Alt', 'Meta', 'OS'];
  function keyNameFromEvent(e) {
    const c = e.code || '';
    if (/^Key[A-Z]$/.test(c)) return c.slice(3);
    if (/^Digit\d$/.test(c)) return c.slice(5);
    if (/^Numpad\d$/.test(c)) return 'Num' + c.slice(6);
    if (/^F\d+$/.test(c)) return c;
    const map = {
      Equal: '=', Minus: '-', Slash: '/', Backslash: '\\', Comma: ',', Period: '.', Semicolon: ';', Quote: "'",
      BracketLeft: '[', BracketRight: ']', Backquote: '`', Space: 'Space', Enter: 'Enter', Tab: 'Tab',
      Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp',
      PageDown: 'PageDown', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight',
      NumpadAdd: 'Num+', NumpadSubtract: 'Num-', NumpadMultiply: 'Num*', NumpadDivide: 'Num/',
    };
    if (map[c]) return map[c];
    const k = e.key || '';
    if (k.length === 1) return k.toUpperCase();
    return k;
  }
  function comboFromEvent(e) {
    if (MODIFIER_KEYS.includes(e.key)) return '';
    const mods = [];
    if (e.ctrlKey || e.metaKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    const key = keyNameFromEvent(e);
    if (!key) return '';
    return (mods.length ? mods.join('+') + '+' : '') + key;
  }
  function actionForCombo(combo) {
    if (!combo) return null;
    const sc = state.doc.settings.shortcuts || {};
    for (const a of ACTION_DEFS) {
      if (sc[a.key] === combo) return a.key;
    }
    return null;
  }
  function runShortcut(action) {
    const r = viewportRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    switch (action) {
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'copy': copySelection(); break;
      case 'cut': cutSelection(); break;
      case 'paste': break; // 粘贴统一由 document 的 paste 事件处理
      case 'duplicate': duplicateSelection(); break;
      case 'selectAll': setSelection(state.doc.blocks.map((b) => b.id)); updateProps(); break;
      case 'delete': deleteSelection(); break;
      case 'zoomIn': zoomAt(cx, cy, 1.2); break;
      case 'zoomOut': zoomAt(cx, cy, 1 / 1.2); break;
      case 'zoomReset': resetZoom(); break;
      case 'fitAll': fitAll(); break;
      case 'fitSelection': fitSelection(); break;
      case 'toggleMd': toggleSelectedMdMode(); break;
      case 'save': saveNow(); showToast('已保存'); break;
      case 'origin': gotoOrigin(); break;
      case 'goto': openGotoDialog(); break;
    }
  }

  function onKeyDown(e) {
    if (overlayOpen) {
      if (e.key === 'Escape') closeOverlay();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openSearch();
      return;
    }
    const t = e.target;
    const edit = isEditingTarget(t);
    if (e.code === 'Space' && !edit) {
      if (!state.spaceHeld) viewport.classList.add('space-pan');
      state.spaceHeld = true;
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      closeCtxMenu();
      if (state.connectMode) { setConnectMode(false); syncToolActive(); e.preventDefault(); }
      else if (CREATE_TOOLS[state.tool]) { setTool('select'); e.preventDefault(); }
      else if (state.editing) { exitEditing(); e.preventDefault(); }
      else if (state.selection.size || state.selectedConnector) { setSelection([]); e.preventDefault(); }
      return;
    }
    if (edit) return;
    // 可配置快捷键统一匹配
    const combo = comboFromEvent(e);
    const act = actionForCombo(combo);
    if (act) {
      if (act !== 'paste') e.preventDefault();
      runShortcut(act);
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    // 固定别名：Ctrl+N 新建纯文本块、Ctrl+Y 连接选中的两个块
    if (mod && k === 'n') { e.preventDefault(); addBlockAtCenter('text'); return; }
    if (mod && k === 'y') { e.preventDefault(); connectSelectedPair(); return; }
    if (e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
    if (e.key.startsWith('Arrow')) {
      if (!state.selection.size) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const before = snapshot();
      for (const b of selectedBlocks()) {
        if (e.key === 'ArrowLeft') b.x -= step;
        if (e.key === 'ArrowRight') b.x += step;
        if (e.key === 'ArrowUp') b.y -= step;
        if (e.key === 'ArrowDown') b.y += step;
        syncBox(b);
      }
      updateHandles();
      updatePropsValues();
      if (Date.now() - lastNudge > 600) pushUndo(before);
      lastNudge = Date.now();
      scheduleSave();
    }
  }

  function onKeyUp(e) {
    if (e.code === 'Space') {
      state.spaceHeld = false;
      viewport.classList.remove('space-pan');
    }
  }

  // ============ 右侧列表项右键菜单 / 类型转换 ============
  function renameBlockFromList(b) {
    if (state.editing) exitEditing();
    setSelection([b.id]);
    updateProps();
    requestAnimationFrame(() => {
      const inp = document.getElementById('blk-name');
      if (inp) { inp.focus(); inp.select(); }
    });
  }
  function replaceBlockType(b, type, extra) {
    if (state.editing === b.id) state.editing = null;
    const keep = { id: b.id, type: type, x: b.x, y: b.y, w: b.w, h: b.h, z: b.z };
    if (b.name) keep.name = b.name;
    if (b.groupId) keep.groupId = b.groupId;
    if (Array.isArray(b.tags) && b.tags.length) keep.tags = b.tags.slice();
    Object.assign(keep, extra || {});
    Object.keys(b).forEach((k) => delete b[k]);
    Object.assign(b, keep);
    renderBlock(b);
    syncBox(b);
    renderBlockList();
    scheduleSave();
  }
  function convertBlockType(b, type) {
    if (!['text', 'markdown', 'code'].includes(b.type) || !['text', 'markdown', 'code'].includes(type)) return;
    if (b.type === type) { showToast('已经是' + TYPE_LABEL[type] + '块'); return; }
    const snap = snapshot();
    const plain = b.type === 'text' ? (b.text || '') : b.type === 'markdown' ? (b.md || '') : (b.code || '');
    const extra = {};
    if (type === 'text') extra.text = plain;
    else if (type === 'markdown') { extra.md = plain; extra.mode = 'render'; }
    else { extra.code = plain; extra.lang = 'text'; }
    replaceBlockType(b, type, extra);
    pushUndo(snap);
    updateProps();
    showToast('已转为' + TYPE_LABEL[type] + '块');
  }
  function tableToMarkdownBlock(b) {
    const rows = Array.isArray(b.rows) ? b.rows : [];
    if (!rows.length) { showToast('表格为空'); return; }
    const snap = snapshot();
    const cols = Math.max(1, ...rows.map((r) => r.length));
    const esc = (c) => String(c == null ? '' : c).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    const pad = (r) => { const a = (r || []).slice(); while (a.length < cols) a.push(''); return a; };
    const sep = '| ' + Array.from({ length: cols }, () => '---').join(' | ') + ' |';
    let md = '';
    if (b.header) {
      md += '| ' + pad(rows[0]).map(esc).join(' | ') + ' |\n' + sep + '\n';
      for (let i = 1; i < rows.length; i++) md += '| ' + pad(rows[i]).map(esc).join(' | ') + ' |\n';
    } else {
      md += '| ' + Array.from({ length: cols }, (_, i) => '列 ' + (i + 1)).join(' | ') + ' |\n' + sep + '\n';
      for (const r of rows) md += '| ' + pad(r).map(esc).join(' | ') + ' |\n';
    }
    replaceBlockType(b, 'markdown', { md: md, mode: 'render' });
    pushUndo(snap);
    updateProps();
    showToast('已转为 Markdown 表格块');
  }
  function openItemMenu(b, x, y) {
    const items = [];
    items.push({ icon: '', label: '重命名', fn: () => renameBlockFromList(b) });
    items.push({ icon: 'trash', label: '删除', fn: () => { setSelection([b.id]); deleteSelection(); } });
    items.push({ icon: 'copy', label: '创建副本', fn: () => { setSelection([b.id]); duplicateSelection(); } });
    if (['text', 'markdown', 'code'].includes(b.type)) {
      items.push({
        label: '修改类型',
        children: [
          { label: '转为纯文本块' + (b.type === 'text' ? '  ✓' : ''), fn: () => convertBlockType(b, 'text') },
          { label: '转为代码块' + (b.type === 'code' ? '  ✓' : ''), fn: () => convertBlockType(b, 'code') },
          { label: '转为Markdown块' + (b.type === 'markdown' ? '  ✓' : ''), fn: () => convertBlockType(b, 'markdown') },
        ],
      });
    }
    if (b.type === 'image' || b.type === 'video') {
      const mp = mediaPathOf(b);
      if (mp) items.push({ icon: 'folder', label: '打开所在目录', fn: () => revealPath(mp) });
    }
    if (b.type === 'table') items.push({ icon: '', label: '转为Markdown表格', fn: () => tableToMarkdownBlock(b) });
    renderCtxMenu(x, y, items);
  }

  // ============ 标签 ============
  function openTagDialog() {
    const sel = selectedBlocks();
    if (!sel.length) { showToast('请先选中要设置标签的块'); return; }
    const render = () => {
      if (!Array.isArray(state.doc.tags)) state.doc.tags = [];
      const tags = state.doc.tags;
      let html = '<div class="dialog dialog-sm tag-dialog" role="dialog" aria-label="标签"><h2>标签</h2>' +
        '<p class="dialog-sub">给选中的 ' + sel.length + ' 个块设置标签。标签名不能是“无标签”。</p><div class="tag-list">';
      if (!tags.length) html += '<div class="tag-empty">还没有标签，在下面新建一个</div>';
      for (const t of tags) {
        const allOn = sel.every((b) => Array.isArray(b.tags) && b.tags.includes(t.name));
        const someOn = sel.some((b) => Array.isArray(b.tags) && b.tags.includes(t.name));
        html += '<label class="tag-row"><input type="checkbox" data-tag-check="' + escHtml(t.name) + '"' + (allOn ? ' checked' : '') + '>' +
          '<input type="color" data-tag-color="' + escHtml(t.name) + '" value="' + escHtml(t.color || '#3A5F8A') + '">' +
          '<span class="tag-name">' + escHtml(t.name) + (someOn && !allOn ? ' <em>(部分)</em>' : '') + '</span>' +
          '<button class="icon-btn sm" data-tag-del="' + escHtml(t.name) + '" title="删除标签">' + window.ICONS.svg('trash', 14) + '</button></label>';
      }
      html += '</div><div class="tag-new-row"><input type="color" id="tag-new-color" value="#3A5F8A" title="新标签颜色">' +
        '<input id="tag-new-name" placeholder="新标签名称" maxlength="24">' +
        '<button class="btn tonal" id="tag-add">添加</button></div>' +
        '<div class="dialog-actions"><button class="btn" id="tag-done">完成</button></div></div>';
      openOverlay(html);
      $$('[data-tag-check]', overlay).forEach((cb) => {
        cb.addEventListener('change', () => {
          const name = cb.dataset.tagCheck;
          const snap = snapshot();
          for (const b of sel) {
            const arr = Array.isArray(b.tags) ? b.tags.slice() : [];
            const i = arr.indexOf(name);
            if (cb.checked && i === -1) arr.push(name);
            if (!cb.checked && i !== -1) arr.splice(i, 1);
            if (arr.length) b.tags = arr; else delete b.tags;
          }
          pushUndo(snap);
          scheduleSave();
          renderBlockList();
          render();
        });
      });
      $$('[data-tag-color]', overlay).forEach((inp) => {
        inp.addEventListener('input', () => {
          const t = state.doc.tags.find((x) => x.name === inp.dataset.tagColor);
          if (!t) return;
          t.color = inp.value;
          scheduleSave();
          renderBlockList();
        });
      });
      $$('[data-tag-del]', overlay).forEach((btn) => {
        btn.addEventListener('click', () => {
          const name = btn.dataset.tagDel;
          const snap = snapshot();
          state.doc.tags = state.doc.tags.filter((t) => t.name !== name);
          for (const b of state.doc.blocks) {
            if (Array.isArray(b.tags)) {
              b.tags = b.tags.filter((n) => n !== name);
              if (!b.tags.length) delete b.tags;
            }
          }
          pushUndo(snap);
          scheduleSave();
          renderBlockList();
          render();
        });
      });
      $('#tag-add').addEventListener('click', () => {
        const inp = $('#tag-new-name');
        const name = inp.value.trim();
        if (!name) { showToast('请输入标签名称'); return; }
        if (name === '无标签') { showToast('标签名不能是“无标签”'); return; }
        if (state.doc.tags.some((t) => t.name === name)) { showToast('标签已存在'); return; }
        const snap = snapshot();
        state.doc.tags.push({ name: name, color: $('#tag-new-color').value || '#3A5F8A' });
        for (const b of sel) {
          const arr = Array.isArray(b.tags) ? b.tags.slice() : [];
          if (!arr.includes(name)) arr.push(name);
          b.tags = arr;
        }
        pushUndo(snap);
        scheduleSave();
        renderBlockList();
        render();
      });
      $('#tag-done').addEventListener('click', closeOverlay);
    };
    render();
  }

  // ============ 全局搜索 ============
  function searchTextOf(b) {
    const parts = [];
    if (b.name) parts.push(b.name);
    if (b.type === 'text') parts.push(b.text || '');
    else if (b.type === 'markdown') parts.push(b.md || '');
    else if (b.type === 'code') parts.push(b.code || '');
    else if (b.type === 'table') parts.push((b.rows || []).map((r) => r.join(' ')).join('\n'));
    else if (b.type === 'image' || b.type === 'video') {
      parts.push(b.alt || '');
      const a = b.assetId && state.doc.assets[b.assetId];
      if (a && a.name) parts.push(a.name);
    } else if (b.type === 'rich') {
      for (const it of b.items || []) {
        if (it.type === 'text') parts.push(it.text || '');
        else if (it.type === 'markdown') parts.push(it.md || '');
        else if (it.type === 'code') parts.push(it.code || '');
        else { const a = it.assetId && state.doc.assets[it.assetId]; if (a && a.name) parts.push(a.name); }
      }
    }
    return parts.join('\n').replace(/\s+/g, ' ').trim();
  }
  function escReg(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function closeSearch() {
    const box = $('#search-box');
    if (!box || box.hidden) return;
    box.hidden = true;
    const res = $('#search-results');
    res.hidden = true;
    res.innerHTML = '';
  }
  function openSearch() {
    const box = $('#search-box');
    if (!box) return;
    box.hidden = false;
    mountIcons();
    const inp = $('#search-input');
    inp.focus();
    inp.select();
    renderSearchResults(inp.value);
  }
  function renderSearchResults(q) {
    const res = $('#search-results');
    q = String(q || '').trim();
    if (!q) { res.hidden = true; res.innerHTML = ''; return; }
    const lq = q.toLowerCase();
    const hits = [];
    for (const b of state.doc.blocks) {
      const txt = searchTextOf(b);
      if (!txt) continue;
      const idx = txt.toLowerCase().indexOf(lq);
      if (idx === -1) continue;
      hits.push({ b, txt, idx });
    }
    res.hidden = false;
    if (!hits.length) {
      res.innerHTML = '<div class="search-empty">没有匹配「' + escHtml(q) + '」的块</div>';
      return;
    }
    let html = '';
    for (const h of hits.slice(0, 60)) {
      const start = Math.max(0, h.idx - 14);
      const snip = (start > 0 ? '…' : '') + h.txt.slice(start, h.idx + q.length + 50) + (h.txt.length > h.idx + q.length + 50 ? '…' : '');
      const re = new RegExp(escReg(q), 'ig');
      const snipHtml = escHtml(snip).replace(re, (m) => '<mark>' + m + '</mark>');
      html += '<div class="search-item" data-id="' + escHtml(h.b.id) + '">' +
        '<span class="si-ico">' + window.ICONS.svg(TYPE_ICON[h.b.type] || 'type', 16) + '</span>' +
        '<span class="si-body"><div class="si-title">' + escHtml(blockDisplayLabel(h.b)) + '</div>' +
        '<div class="si-snip">' + snipHtml + '</div></span></div>';
    }
    res.innerHTML = html;
    $$('.search-item', res).forEach((el) => {
      el.addEventListener('click', () => {
        const b = blockById(el.dataset.id);
        if (!b) return;
        closeSearch();
        if (state.editing) exitEditing();
        setSelection([b.id]);
        animateGotoWorld(b.x + b.w / 2, b.y + b.h / 2);
      });
    });
  }

  // ============ 初始化 ============
  function mountIcons() {
    $$('[data-icon]').forEach((el) => {
      el.innerHTML = window.ICONS.svg(el.dataset.icon, 18);
    });
  }

  // 自绘悬浮提示：接管所有 title 属性，不再显示 WebView 默认的提示框
  function initTooltips() {
    const tip = document.createElement('div');
    tip.id = 'tip';
    tip.hidden = true;
    document.body.appendChild(tip);
    let timer = 0;
    const hide = () => { clearTimeout(timer); tip.hidden = true; };
    document.addEventListener('pointerover', (e) => {
      const el = e.target.closest && e.target.closest('[data-tip], [title]');
      clearTimeout(timer);
      if (!el) { tip.hidden = true; return; }
      if (!el.dataset.tip) {
        const t = el.getAttribute('title');
        if (!t) { tip.hidden = true; return; }
        el.dataset.tip = t;
        el.removeAttribute('title');
      }
      timer = setTimeout(() => {
        tip.textContent = el.dataset.tip;
        tip.hidden = false;
        tip.style.left = '0px';
        tip.style.top = '0px';
        const r = el.getBoundingClientRect();
        const tr = tip.getBoundingClientRect();
        let x = r.left + r.width / 2 - tr.width / 2;
        let y = r.bottom + 8;
        if (y + tr.height > window.innerHeight - 4) y = r.top - tr.height - 8;
        x = Math.max(6, Math.min(window.innerWidth - tr.width - 6, x));
        y = Math.max(6, y);
        tip.style.left = Math.round(x) + 'px';
        tip.style.top = Math.round(y) + 'px';
      }, 380);
    });
    document.addEventListener('pointerout', (e) => {
      const el = e.target.closest && e.target.closest('[data-tip]');
      if (el) hide();
    });
    document.addEventListener('pointerdown', hide, true);
    window.addEventListener('blur', hide);
  }

  function fullRender() {
    world.innerHTML = '';
    blockEls.clear();
    connEls.clear();
    nameEls.clear();
    nameLayer.innerHTML = '';
    for (const b of state.doc.blocks) {
      const el = document.createElement('div');
      el.className = 'block block-' + b.type;
      el.dataset.id = b.id;
      world.appendChild(el);
      blockEls.set(b.id, el);
      bindBlockEvents(el);
      syncBox(b);
      renderBlock(b);
    }
    world.appendChild(connLayer);
    world.appendChild(connHandles);
    world.appendChild(handlesLayer);
    world.appendChild(nameLayer);
    renderConnectors();
    updateSelectionUI();
    emptyHint.hidden = state.doc.blocks.length > 0;
  }

  async function init() {
    // 优先从磁盘读最新的自动保存（页面刷新后不会退回启动时的旧快照）
    let saved = window.__INITIAL_STATE__;
    if (window.ipc) {
      try {
        const t = await ipc('loadautosave', '');
        if (t) saved = JSON.parse(t);
      } catch (e) { /* 读不到就用启动时注入的状态 */ }
    }
    let hasSaved = false;
    if (saved && typeof saved === 'object' && Array.isArray(saved.blocks)) {
      hasSaved = true;
      state.doc.title = typeof saved.title === 'string' && saved.title ? saved.title : '未命名画布';
      state.doc.blocks = saved.blocks;
      state.doc.assets = saved.assets && typeof saved.assets === 'object' ? saved.assets : {};
      state.doc.connectors = Array.isArray(saved.connectors) ? saved.connectors : [];
      state.doc.tags = Array.isArray(saved.tags) ? saved.tags : [];
      state.doc.settings = mergeSettings(saved.settings);
      if (saved.view && isFinite(saved.view.x) && isFinite(saved.view.y)) {
        state.view = { x: +saved.view.x || 0, y: +saved.view.y || 0, scale: clamp(+saved.view.scale || 1, 0.1, 4) };
      }
    } else {
      state.doc.settings = defaultSettings();
    }

    // 规整数据
    const ids = new Set();
    for (const b of state.doc.blocks) {
      if (!b.id || ids.has(b.id)) b.id = newId('b');
      ids.add(b.id);
      if (typeof b.x !== 'number') b.x = 0;
      if (typeof b.y !== 'number') b.y = 0;
      if (typeof b.w !== 'number' || b.w < 1) b.w = 240;
      if (typeof b.h !== 'number' || b.h < 1) b.h = 120;
      if (typeof b.z !== 'number') b.z = 1;
      if (b.type === 'markdown' && !b.mode) b.mode = 'render';
      if (b.type === 'table') {
        if (!Array.isArray(b.rows) || !b.rows.length) b.rows = [['列 1', '列 2', '列 3'], ['', '', '']];
        if (typeof b.header !== 'boolean') b.header = true;
      }
      if (b.type === 'image' || b.type === 'video') { if (b.alt == null) b.alt = ''; }
    }
    if (Array.isArray(state.doc.connectors)) {
      state.doc.connectors = state.doc.connectors.filter((c) => c && c.a && c.b);
      for (const c of state.doc.connectors) {
        if (!c.id) c.id = newId('c');
        if (!c.color) c.color = CONN_COLORS[1];
        if (!c.width) c.width = 2;
      }
    }

    normalizeTags();

    syncTitleUI();
    if (!hasSaved) {
      const r = viewportRect();
      state.view = { x: Math.round(r.width / 2), y: Math.round(r.height / 2), scale: 1 };
    }

    applySettings();
    applyView();
    fullRender();
    updateProps();
    updateStatus();
    updateHistoryButtons();
    mountIcons();
    if (window.ipc) ipc('title', state.doc.title).catch(() => {});

    // ---------- 事件绑定 ----------
    viewport.addEventListener('pointerdown', onViewportPointerDown);
    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('dblclick', onViewportDblClick);
    viewport.addEventListener('contextmenu', onViewportContextMenu);
    viewport.addEventListener('pointermove', (e) => {
      const p = screenToWorld(e.clientX, e.clientY);
      state.lastPointerWorld = p;
      statusCoords.textContent = Math.round(p.x) + ', ' + Math.round(p.y);
    });

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', () => {
      state.spaceHeld = false;
      viewport.classList.remove('space-pan');
    });

    document.addEventListener('pointerdown', (e) => {
      if (!ctxMenu.hidden && !e.target.closest('#ctx-menu')) closeCtxMenu();
    }, true);

    overlay.addEventListener('pointerdown', (e) => {
      if (e.target === overlay) closeOverlay();
    });

    // 顶部全局搜索
    $('#btn-search').addEventListener('click', openSearch);
    $('#search-close').addEventListener('click', closeSearch);
    const searchInput = $('#search-input');
    searchInput.addEventListener('input', () => renderSearchResults(searchInput.value));
    searchInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
      else if (e.key === 'Enter') {
        const first = $('#search-results .search-item');
        if (first) first.click();
      }
    });
    document.addEventListener('pointerdown', (e) => {
      const box = $('#search-box');
      if (box && !box.hidden && !(e.target.closest && (e.target.closest('#search-box') || e.target.closest('#btn-search')))) closeSearch();
    }, true);
    propsPanel.addEventListener('focusin', () => { if (state.editing) exitEditing(); });

    // 右侧栏整块区域右键都打开“排序方式 / 分组依据”自绘菜单（包括空白处和标题）
    $('#rightbar').addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openListMenu(e.clientX, e.clientY);
    });
    // 兜底：除输入框外不再弹出 WebView 默认的“返回/刷新/另存为”菜单
    document.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented) return;
      const t = e.target;
      if (t && t.closest && t.closest('input, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
    });

    // 顶栏
    $('#btn-undo').addEventListener('click', undo);
    $('#btn-redo').addEventListener('click', redo);
    $('#btn-fonts').addEventListener('click', openFontsDialog);
    $('#btn-settings').addEventListener('click', openSettingsDialog);
    $('#btn-theme').addEventListener('click', openThemeDialog);
    $('#btn-save').addEventListener('click', saveKnf);
    $('#btn-load').addEventListener('click', loadKnf);

    // 自绘标题栏拖动：按住顶栏移动超过阈值后，用指针增量移动窗口（不做任何单击动作，不影响单击/双击/选字）
    const topbarEl = $('#topbar');
    topbarEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const t = e.target;
      if (!t.closest) return;
      if (t.closest('button, input')) return;
      const sx = e.clientX, sy = e.clientY;
      let dragging = false, raf = 0, dirty = false;
      const tick = () => {
        raf = 0;
        if (!dragging) return;
        if (dirty) {
          dirty = false;
          if (window.ipc) window.ipc.postMessage('0|winmovehover|');
        }
      };
      const move = (ev) => {
        if (!dragging) {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
          dragging = true;
          document.body.classList.add('win-dragging');
          if (window.ipc) window.ipc.postMessage('0|winmovegrab|');
          dirty = true;
          if (!raf) raf = requestAnimationFrame(tick);
          return;
        }
        dirty = true;
        if (!raf) raf = requestAnimationFrame(tick);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        document.body.classList.remove('win-dragging');
        if (dragging) {
          if (window.ipc) window.ipc.postMessage('0|winmoveend|');
          suppressTitleClick = true;
          setTimeout(() => { suppressTitleClick = false; }, 0);
        }
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    topbarEl.addEventListener('dblclick', (e) => {
      if (e.target.closest && e.target.closest('button, input, #doc-title-wrap')) return;
      if (window.ipc) ipc('winmax', '').catch(() => {});
    });
    $('#win-min').addEventListener('click', () => { if (window.ipc) ipc('winmin', '').catch(() => {}); });
    $('#win-max').addEventListener('click', () => { if (window.ipc) ipc('winmax', '').catch(() => {}); });
    $('#win-close').addEventListener('click', () => {
      window.__onHideToTray();
    });
    $$('#win-edges [data-win-resize]').forEach((el) => {
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        if (window.ipc) ipc('winresize', el.dataset.winResize).catch(() => {});
      });
    });
    if (window.matchMedia) {
      try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
          const tm = state.doc.settings.theme || {};
          if (!tm.mode || tm.mode === 'auto') applyTheme();
        });
      } catch (e) { /* 忽略 */ }
    }
    $('#btn-help').addEventListener('click', openShortcutsDialog);
    $('#btn-panel').addEventListener('click', () => {
      state.doc.settings.rightbarOpen = !state.doc.settings.rightbarOpen;
      applyRightbar();
      scheduleSave();
    });
    // 标题：默认显示为文本（按住可拖窗口），单击进入编辑；编辑时输入框正常选字
    function enterTitleEdit() {
      docTitle.value = state.doc.title;
      docTitle.hidden = false;
      if (docTitleText) docTitleText.hidden = true;
      docTitle.focus();
      docTitle.select();
    }
    function commitTitleEdit() {
      if (docTitle.hidden) return;
      const v = docTitle.value.trim() || '未命名画布';
      state.doc.title = v;
      docTitle.hidden = true;
      if (docTitleText) docTitleText.hidden = false;
      syncTitleUI();
      if (window.ipc) ipc('title', v).catch(() => {});
      scheduleSave();
    }
    if (docTitleWrap) {
      docTitleWrap.addEventListener('click', () => {
        if (suppressTitleClick) { suppressTitleClick = false; return; }
        if (docTitle.hidden) enterTitleEdit();
      });
      docTitleWrap.addEventListener('dblclick', (e) => e.stopPropagation());
    }
    docTitle.addEventListener('input', () => {
      const v = docTitle.value.trim() || '未命名画布';
      state.doc.title = v;
      if (docTitleText) docTitleText.textContent = docTitle.value.trim() || '未命名画布';
      if (window.ipc) ipc('title', v).catch(() => {});
      scheduleSave();
    });
    docTitle.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); docTitle.blur(); }
      else if (e.key === 'Escape') { e.preventDefault(); docTitle.value = state.doc.title; docTitle.blur(); }
    });
    docTitle.addEventListener('blur', commitTitleEdit);

    // 左侧工具栏：点击选中工具，再在画布上拖动绘制创建块（图片/视频直接弹文件选择，流程线保持点选两端）
    setTool('select');
    $$('#toolbar [data-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.add;
        if (type === 'image' || type === 'video') {
          setTool('select');
          ipc('dlgmedia', type).then((path) => {
            if (!path) return;
            if (type === 'image') insertImageAsset(path, baseName(path));
            else insertVideoAsset(path, baseName(path));
          }).catch(() => {});
          return;
        }
        if (state.tool === type && !state.connectMode) { setTool('select'); return; }
        state.tool = type;
        if (state.connectMode) setConnectMode(false);
        viewport.classList.add('create-mode');
        syncToolActive();
        showToast('在画布上按住拖动，拉出范围创建「' + TYPE_LABEL[type] + '」块');
      });
    });
    $$('#toolbar [data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.tool === 'connect') {
          setTool('select');
          setConnectMode(!state.connectMode);
          syncToolActive();
        } else {
          setTool('select');
        }
      });
    });

    // 状态栏缩放
    $('#zoom-out').addEventListener('click', () => { const r = viewportRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.2); });
    $('#zoom-in').addEventListener('click', () => { const r = viewportRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.2); });
    $('#zoom-fit').addEventListener('click', fitAll);
    zoomLabel.addEventListener('click', resetZoom);

    // 图片/视频通过系统对话框按绝对路径引用（见 dlgmedia）
    // 系统剪贴板粘贴：内部块标记 / Excel 表格 / 文件路径 / 纯文本
    document.addEventListener('paste', (e) => {
      if (overlayOpen) return;
      const cd = e.clipboardData;
      // 正在编辑表格：TSV 填充单元格
      if (state.editing) {
        const eb = blockById(state.editing);
        if (eb && eb.type === 'table' && cd) {
          const t = cd.getData('text/plain');
          if (t) { e.preventDefault(); pasteIntoTable(eb, t); }
        }
        return;
      }
      if (isEditingTarget(e.target)) return;
      if (!cd) return;
      const text = cd.getData('text/plain') || '';
      const html = cd.getData('text/html') || '';
      const files = cd.files ? Array.from(cd.files) : [];
      e.preventDefault();
      (async () => {
        // 剪贴板还是我们上次复制的块内容 → 直接粘贴一份相同的块
        const recorded = files.length ? null : clipboardStillOurs(text);
        if (recorded) { pasteBlocks(recorded); return; }
        const internal = html ? blocksFromClipboardHtml(html) : null;
        if (internal) { pasteBlocks(internal); return; }
        handleExternalPaste(text, html, files);
      })();
    });

    // 关闭窗口：默认最小化到托盘；从托盘菜单“退出”才真正退出（退出前有未保存修改则询问）
    window.__onHideToTray = function () {
      saveNow();
      if (window.ipc) ipc('winhidetray', '').catch(() => {});
    };
    let closingNow = false;
    async function flushAndClose() {
      closingNow = true;
      saveNow();
      if (window.ipc) ipc('winclose', '').catch(() => {});
    }
    window.__onCloseRequest = async function () {
      if (closingNow || !state.fileDirty || state.doc.settings.closePrompt === false) { await flushAndClose(); return; }
      const choice = await new Promise((resolve) => {
        modalCancel = () => resolve('cancel');
        openOverlay('<div class="dialog dialog-sm" role="alertdialog"><h2>保存更改</h2><p class="dialog-sub">当前画布有未保存为 .knf 文件的修改，关闭前是否保存？</p>' +
          '<div class="dialog-actions"><button class="btn tonal" id="cl-cancel">取消</button>' +
          '<button class="btn tonal" id="cl-discard">不保存</button>' +
          '<button class="btn" id="cl-save">保存</button></div></div>');
        const done = (v) => { modalCancel = null; closeOverlay(); resolve(v); };
        $('#cl-cancel').addEventListener('click', () => done('cancel'));
        $('#cl-discard').addEventListener('click', () => done('discard'));
        $('#cl-save').addEventListener('click', () => done('save'));
      });
      if (choice === 'cancel') return;
      if (choice === 'save') {
        const ok = await saveKnf();
        if (!ok) return;
      }
      await flushAndClose();
    };

    // 离开前保存
    window.addEventListener('beforeunload', saveNow);
    initTooltips();
    migrateTempAssets().then(() => cleanupOrphanAssets()).then(() => restoreAssets());
  }

  init();
})();
