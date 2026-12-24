/* Govee Studio — Native Home Assistant Custom Sidebar Panel (v2.0.5) */

const WARM_WHITES = [
  { k: '2.2k', kelvin: 2200, name: 'Candlelight', hex: '#FF9338' },
  { k: '2.5k', kelvin: 2500, name: 'Soft Amber', hex: '#FFA64D' },
  { k: '2.7k', kelvin: 2700, name: 'Warm White', hex: '#FFB86C' },
  { k: '3.0k', kelvin: 3000, name: 'Halogen', hex: '#FFC98B' },
  { k: '3.5k', kelvin: 3500, name: 'Neutral', hex: '#FFDDB0' },
  { k: '4.0k', kelvin: 4000, name: 'Crisp', hex: '#FFECD2' },
  { k: '5.0k', kelvin: 5000, name: 'Daylight', hex: '#FFF6E8' },
];

const VIVID_SWATCHES = [
  { name: 'Red', hex: '#FF1E1E' },
  { name: 'Orange', hex: '#FF7A00' },
  { name: 'Yellow', hex: '#FFD400' },
  { name: 'Green', hex: '#00E676' },
  { name: 'Cyan', hex: '#00E5FF' },
  { name: 'Blue', hex: '#1E6BFF' },
  { name: 'Purple', hex: '#9D00FF' },
  { name: 'Pink', hex: '#FF0080' },
];

const ILLUMINATE_WHITES = [
  { label: '2200K', kelvin: 2200 },
  { label: '2700K', kelvin: 2700 },
  { label: '3500K', kelvin: 3500 },
  { label: '4500K', kelvin: 4500 },
  { label: '6500K', kelvin: 6500 },
];

// 5-band rainbow stays well under Govee's ~10 req/min Cloud OpenAPI limit (5 calls)
const RAINBOW_RING = [
  '#FF0040', '#FF0040', '#FF0040',
  '#FFD400', '#FFD400',
  '#00E676', '#00E676', '#00E676',
  '#00B8FF', '#00B8FF', '#00B8FF',
  '#9D00FF', '#9D00FF',
];

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function arcPath(cx, cy, innerR, outerR, startDeg, endDeg) {
  const rad = (d) => ((d - 90) * Math.PI) / 180;
  const x1 = cx + outerR * Math.cos(rad(startDeg));
  const y1 = cy + outerR * Math.sin(rad(startDeg));
  const x2 = cx + outerR * Math.cos(rad(endDeg));
  const y2 = cy + outerR * Math.sin(rad(endDeg));
  const x3 = cx + innerR * Math.cos(rad(endDeg));
  const y3 = cy + innerR * Math.sin(rad(endDeg));
  const x4 = cx + innerR * Math.cos(rad(startDeg));
  const y4 = cy + innerR * Math.sin(rad(startDeg));
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M${x1.toFixed(1)} ${y1.toFixed(1)}A${outerR} ${outerR} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}L${x3.toFixed(1)} ${y3.toFixed(1)}A${innerR} ${innerR} 0 ${large} 0 ${x4.toFixed(1)} ${y4.toFixed(1)}Z`;
}

function hexToRgb(hex) {
  const c = (hex || '#FFB86C').replace('#', '');
  return {
    r: parseInt(c.slice(0, 2), 16) || 255,
    g: parseInt(c.slice(2, 4), 16) || 184,
    b: parseInt(c.slice(4, 6), 16) || 108,
  };
}

function lerpHex(a, b, t) {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  const toH = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${toH(ra.r + (rb.r - ra.r) * t)}${toH(ra.g + (rb.g - ra.g) * t)}${toH(ra.b + (rb.b - ra.b) * t)}`.toUpperCase();
}

function thumbSvg(ringColors, mainColor, size = 48) {
  const cols = ringColors && ringColors.length ? ringColors : [mainColor || '#FFB86C'];
  const n = Math.min(16, cols.length);
  const step = 360 / n;
  const gap = n > 1 ? 3 : 0;
  const paths = cols.slice(0, n).map((c, i) =>
    `<path d="${arcPath(32, 32, 20.5, 28.5, i * step + gap / 2, (i + 1) * step - gap / 2)}" fill="${esc(c)}" />`
  ).join('');
  return `<svg viewBox="0 0 64 64" width="${size}" height="${size}"><circle cx="32" cy="32" r="30" fill="#0f172a"/>${paths}<circle cx="32" cy="32" r="16.5" fill="${esc(mainColor || '#FFB86C')}"/></svg>`;
}

class GoveeStudioPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._hass = null;
    this._loaded = false;
    this._tab = 'studio';
    this._devices = [];
    this._presets = [];
    this._animations = [];
    this._playback = null;
    this._lanStatus = {};
    this._cloud = {};
    this._cloudBusy = false;
    this._sceneFilter = 'all';
    this._activeId = '';
    this._syncBoth = false;
    this._selectedSegs = Array.from({ length: 13 }, (_, i) => i);
    this._mainSel = true;
    this._pickerColor = '#FFB86C';
    this._toast = '';
    this._saveTimer = null;
    this._pendingPatches = {};
    this._activeAnimId = '';
    this._activeKfIdx = 0;
    this._showAddDevice = false;
    this._showSavePreset = false;
    this._editingDevId = '';
    this._scanning = false;
  }

  set hass(value) {
    this._hass = value;
    if (!this._loaded && value) {
      this._loaded = true;
      void this._bootstrap();
    }
  }

  async _api(method, path, data) {
    return this._hass.callApi(method, `govee_studio/${path}`, data);
  }

  _notify(msg) {
    this._toast = msg;
    this._render();
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this._toast = '';
      this._render();
    }, 3400);
  }

  async _bootstrap() {
    try {
      const res = await this._api('GET', 'bootstrap');
      this._devices = res.devices || [];
      this._presets = res.presets || [];
      this._animations = res.animations || [];
      this._playback = res.playback || null;
      this._lanStatus = res.lan_status || {};
      this._cloud = res.cloud || {};
      this._activeId = this._devices[0]?.id || '';
      const first = this._devices[0];
      if (first) {
        this._selectedSegs = Array.from({ length: first.segment_count || 13 }, (_, i) => i);
        this._mainSel = first.protocol_mode === 'standard' || first.layout_type === 'bulb';
        this._pickerColor = first.main_color || first.segments?.[0] || '#FFB86C';
      }
      this._activeAnimId = this._animations[0]?.id || '';
      if (this._devices.length === 0) this._tab = 'devices';
      this._render();
    } catch (err) {
      this._notify(`Failed to load Govee Studio: ${err?.message || err}`);
    }
  }

  _activeDevice() {
    return this._devices.find((d) => d.id === this._activeId) || this._devices[0];
  }

  _targetIds() {
    const active = this._activeDevice();
    if (!active) return [];
    if (this._syncBoth && active.layout_type === 'ceiling_ring_main') {
      return this._devices.filter((d) => d.layout_type === 'ceiling_ring_main').map((d) => d.id);
    }
    return [active.id];
  }

  _pushState(ids, patch) {
    for (const dev of this._devices) {
      if (ids.includes(dev.id)) {
        Object.assign(dev, patch);
        this._pendingPatches[dev.id] = { ...(this._pendingPatches[dev.id] || {}), ...patch };
      }
    }
    this._render();
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(async () => {
      const batch = this._pendingPatches;
      this._pendingPatches = {};
      for (const [id, merged] of Object.entries(batch)) {
        try {
          const res = await this._api('PUT', `devices/${id}`, merged);
          if (res?.lan_status) this._lanStatus = res.lan_status;
          if (res?.cloud) this._cloud = res.cloud;
        } catch (err) {
          this._notify(`Update failed: ${err?.message || err}`);
        }
      }
      const activeTag = this.shadowRoot?.activeElement?.tagName;
      if (activeTag !== 'INPUT' && activeTag !== 'SELECT') {
        this._render();
      }
    }, 110);
  }

  _styles() {
    return `
      :host {
        display: block;
        min-height: 100vh;
        background: var(--primary-background-color, #111827);
        color: var(--primary-text-color, #f1f5f9);
        font-family: var(--paper-font-body1_-_font-family, system-ui, -apple-system, sans-serif);
        box-sizing: border-box;
      }
      * { box-sizing: border-box; }
      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 10px 16px;
        background: var(--app-header-background-color, var(--card-background-color, #1c2331));
        border-bottom: 1px solid var(--divider-color, #2b3548);
        position: sticky; top: 0; z-index: 20;
      }
      .title { font-size: 16px; font-weight: 700; white-space: nowrap; flex-shrink: 0; }
      .tabs {
        display: flex; gap: 4px; overflow-x: auto; flex-wrap: nowrap;
        -webkit-overflow-scrolling: touch; scrollbar-width: none;
      }
      .tabs::-webkit-scrollbar { display: none; }
      .tab {
        border: 1px solid transparent;
        background: transparent;
        color: var(--secondary-text-color, #94a3b8);
        padding: 6px 11px;
        border-radius: 8px;
        cursor: pointer;
        font-size: 13px;
        font-weight: 500;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .tab.active {
        background: rgba(3, 169, 244, 0.16);
        color: #03a9f4;
        border-color: rgba(3, 169, 244, 0.35);
      }
      .wrap { max-width: 1280px; margin: 0 auto; padding: 16px; }
      .grid { display: grid; grid-template-columns: 1.3fr 1fr; gap: 16px; }
      @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
      .card {
        background: var(--card-background-color, #1c2331);
        border: 1px solid var(--divider-color, #2b3548);
        border-radius: 12px;
        padding: 16px;
      }
      .warn {
        background: rgba(245, 158, 11, 0.12);
        border: 1px solid rgba(245, 158, 11, 0.4);
        color: #fbbf24;
        border-radius: 10px;
        padding: 12px 14px;
        font-size: 12px;
        line-height: 1.5;
        margin-bottom: 14px;
      }
      .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .between { justify-content: space-between; }
      .btn {
        border: 1px solid var(--divider-color, #334155);
        background: transparent;
        color: var(--primary-text-color, #f1f5f9);
        padding: 7px 12px;
        border-radius: 8px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
      }
      .btn.primary { background: #03a9f4; border-color: #03a9f4; color: #fff; }
      .btn.active { border-color: #03a9f4; background: rgba(3,169,244,0.16); color: #38bdf8; }
      .btn.warnbtn { border-color: #f59e0b; background: rgba(245,158,11,0.16); color: #fbbf24; }
      .btn.danger { color: #f87171; }
      .btn:disabled { opacity: 0.55; cursor: default; }
      .muted { color: var(--secondary-text-color, #94a3b8); font-size: 12px; }
      .mono { font-family: ui-monospace, SFMono-Regular, monospace; font-variant-numeric: tabular-nums; }
      .stage {
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        padding: 14px; margin: 14px 0; border-radius: 12px;
        background: rgba(15, 23, 42, 0.35);
      }
      .ww-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; margin-top: 8px; }
      .ww {
        display: flex; flex-direction: column; align-items: center; gap: 4px;
        border: 1px solid var(--divider-color, #334155); border-radius: 8px;
        padding: 5px; background: transparent; cursor: pointer; color: inherit;
        font-size: 10px;
      }
      .ww-chip { width: 100%; height: 22px; border-radius: 5px; border: 1px solid rgba(255,255,255,0.2); }
      .slider-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 14px; }
      @media (max-width: 600px) { .slider-row { grid-template-columns: 1fr; } }
      input[type="range"] { width: 100%; accent-color: #03a9f4; }
      input[type="text"], input[type="password"], input[type="number"], select {
        width: 100%; padding: 7px 10px; border-radius: 8px;
        border: 1px solid var(--divider-color, #334155);
        background: var(--secondary-background-color, #0f172a);
        color: var(--primary-text-color, #f1f5f9);
        font-size: 12px;
      }
      .ok-banner {
        background: rgba(16, 185, 129, 0.12);
        border: 1px solid rgba(16, 185, 129, 0.35);
        color: #6ee7b7;
        border-radius: 10px;
        padding: 10px 12px;
        font-size: 12px;
      }
      .scene-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
        gap: 8px;
        max-height: 280px;
        overflow-y: auto;
        margin-top: 10px;
      }
      .scene-btn {
        display: flex; flex-direction: column; align-items: flex-start; gap: 3px;
        border: 1px solid var(--divider-color, #334155);
        background: rgba(15, 23, 42, 0.35);
        color: var(--primary-text-color, #f1f5f9);
        padding: 8px 10px;
        border-radius: 8px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        text-align: left;
      }
      .scene-btn.active {
        border-color: #03a9f4;
        background: rgba(3, 169, 244, 0.18);
        color: #38bdf8;
      }
      .scene-kind { font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--secondary-text-color, #94a3b8); }
      .preset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
      .dev-list { display: flex; flex-direction: column; gap: 10px; }
      .dev-row {
        display: flex; flex-direction: column; gap: 10px;
        padding: 14px; border-radius: 10px;
        background: var(--card-background-color, #1c2331);
        border: 1px solid var(--divider-color, #2b3548);
      }
      .edit-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }
      .toast {
        position: fixed; bottom: 18px; right: 18px; left: 18px; z-index: 50;
        background: #0284c7; color: #fff; padding: 10px 14px; border-radius: 8px;
        font-size: 12px; font-weight: 500; box-shadow: 0 8px 24px rgba(0,0,0,0.35);
        max-width: 420px; margin-left: auto;
      }
      .strip-segs { display: grid; grid-template-columns: repeat(auto-fit, minmax(26px, 1fr)); gap: 6px; width: 100%; }
      .strip-seg { height: 48px; border-radius: 6px; border: 2px solid transparent; cursor: pointer; }
      .strip-seg.sel { border-color: #03a9f4; }
    `;
  }

  _renderEmptyState() {
    return `
      <div class="card" style="text-align:center;padding:34px 20px">
        <div style="font-size:17px;font-weight:700;margin-bottom:8px">No Govee lights added yet</div>
        <p class="muted" style="max-width:480px;margin:0 auto 18px;line-height:1.5">
          Connect your free <strong>Govee Platform API Key</strong> above to auto-import all your lights, real names, 13 outer ring segments, and Govee Home app scenes — or add a light by IP for local LAN control.
        </p>
        <div class="row" style="justify-content:center">
          <button class="btn primary" id="empty-add">Add Device by IP</button>
          <button class="btn" id="empty-scan">${this._scanning ? 'Scanning...' : 'Scan Local LAN'}</button>
        </div>
      </div>`;
  }

  _renderStudio() {
    const dev = this._activeDevice();
    if (!dev) return this._renderEmptyState();
    const isDual = dev.layout_type === 'ceiling_ring_main';
    const segs = dev.segments || [];
    const count = segs.length || 13;

    const ringOn = dev.power && dev.ring_power !== false;
    const mainOn = dev.power && dev.main_power !== false;
    const isSpinning = this._playback && this._playback.target_device_ids?.includes(dev.id);
    let visualizer = '';
    if (isDual) {
      const step = 360 / count;
      const gap = count > 1 ? 2.4 : 0;
      const paths = segs.map((c, i) => {
        const sel = this._selectedSegs.includes(i);
        return `<path data-seg="${i}" d="${arcPath(160, 160, 102, 134, i * step + gap / 2, (i + 1) * step - gap / 2)}"
          fill="${ringOn ? esc(c) : '#1e293b'}" fill-opacity="${ringOn ? Math.max(0.28, dev.ring_brightness / 100) : 0.45}"
          stroke="${sel ? '#03A9F4' : 'rgba(15,23,42,0.5)'}" stroke-width="${sel ? 3 : 1}" style="cursor:pointer"/>`;
      }).join('');
      visualizer = `
        <svg viewBox="0 0 320 320" width="290" height="290" style="max-width:100%;height:auto">
          <circle cx="160" cy="160" r="142" fill="#0f172a" stroke="#334155" stroke-width="2"/>
          ${paths}
          <circle data-main="1" cx="160" cy="160" r="88"
            fill="${mainOn ? esc(dev.main_color) : '#1e293b'}"
            fill-opacity="${mainOn ? Math.max(0.28, dev.main_brightness / 100) : 0.9}"
            stroke="${this._mainSel ? '#03A9F4' : 'rgba(148,163,184,0.35)'}" stroke-width="${this._mainSel ? 3.5 : 1.5}" style="cursor:pointer"/>
          <text x="160" y="156" text-anchor="middle" font-size="11" font-weight="600" fill="${mainOn ? 'rgba(15,23,42,0.75)' : '#94a3b8'}" pointer-events="none">MAIN PANEL</text>
          <text x="160" y="174" text-anchor="middle" font-size="12" class="mono" fill="${mainOn ? 'rgba(15,23,42,0.85)' : '#64748b'}" pointer-events="none">${mainOn ? `${dev.main_brightness}% · ${esc(dev.main_color)}` : 'OFF'}</text>
        </svg>`;
    } else {
      visualizer = `<div class="strip-segs">${segs.map((c, i) =>
        `<button class="strip-seg ${this._selectedSegs.includes(i) ? 'sel' : ''}" data-seg="${i}" style="background:${ringOn ? esc(c) : '#334155'}"></button>`
      ).join('')}</div>`;
    }

    const isCloudMode = dev.protocol_mode === 'cloud';
    const isHybridMode = dev.protocol_mode === 'hybrid';
    const modeLabel = isHybridMode
      ? `Hybrid (Cloud + LAN ${dev.ip || 'no IP'})`
      : isCloudMode
      ? 'Official Cloud API'
      : dev.protocol_mode === 'standard'
      ? `Standard LAN ${dev.ip || ''}`
      : `${dev.protocol_mode} (exp. LAN)`;
    const scenes = Array.isArray(dev.cloud_scenes) ? dev.cloud_scenes : [];
    const filteredScenes = this._sceneFilter === 'all'
      ? scenes
      : scenes.filter((s) => (s.kind || 'scene') === this._sceneFilter);

    return `
      ${!isCloudMode && !isHybridMode && !dev.lan_enabled ? `
        <div class="warn row between">
          <span><strong>LAN Control is switched OFF</strong> for ${esc(dev.name)} — changes won't be sent to ${esc(dev.ip)}.</span>
          <button class="btn warnbtn" id="enable-lan-now">Turn LAN On</button>
        </div>` : ''}
      <div class="row between" style="margin-bottom:12px">
        <div class="row">
          ${this._devices.map((d) => `<button class="btn ${d.id === dev.id ? 'active' : ''}" data-pick-dev="${esc(d.id)}">${esc(d.name)} <span class="muted mono">${esc(d.sku)}</span></button>`).join('')}
        </div>
        <div class="row">
          ${this._devices.filter((d) => d.layout_type === 'ceiling_ring_main').length >= 2 ? `<button class="btn ${this._syncBoth ? 'active' : ''}" id="sync-both">Sync Both H60A1s</button>` : ''}
          <button class="btn primary" id="save-preset-btn">Save Preset</button>
        </div>
      </div>

      ${this._showSavePreset ? `
        <div class="card" style="margin-bottom:12px">
          <div class="row">
            <input type="text" id="preset-name-input" value="${esc(dev.name)} Look" placeholder="Preset name..." style="flex:1;min-width:180px"/>
            <button class="btn primary" id="confirm-save-preset">Save</button>
            <button class="btn" id="cancel-save-preset">Cancel</button>
          </div>
        </div>` : ''}

      <div class="grid">
        <div class="card">
          <div class="row between">
            <div>
              <div style="font-size:16px;font-weight:600">${esc(dev.name)}</div>
              <div class="muted mono">${esc(dev.sku)} · ${esc(modeLabel)} · ${count} segs</div>
            </div>
            <div class="row">
              <button class="btn" data-test-dev="${esc(dev.id)}">Test</button>
              <button class="btn ${dev.power ? 'active' : ''}" id="toggle-power">${dev.power ? 'On' : 'Off'}</button>
            </div>
          </div>
          <div class="stage">${visualizer}</div>
          ${isDual ? `
          <div class="row between" style="margin-bottom:10px">
            <div class="row">
              <button class="btn ${ringOn ? 'active' : ''}" id="toggle-ring-power">Ring: ${ringOn ? 'On' : 'Off'}</button>
              <button class="btn ${mainOn ? 'active' : ''}" id="toggle-main-power">Main: ${mainOn ? 'On' : 'Off'}</button>
            </div>
            <div class="row">
              <button class="btn" id="op-rainbow">Rainbow Ring</button>
              ${isSpinning
                ? `<button class="btn active" id="stop-anim-inline">Stop Spin</button>`
                : `<button class="btn primary" id="spin-rainbow">${isCloudMode || isHybridMode ? 'Rainbow Scene' : 'Spin Rainbow'}</button>`}
            </div>
          </div>` : ''}
          <div class="row" style="margin-bottom:8px">
            <button class="btn" id="sel-ring">${isDual ? 'Select Ring' : 'All'}</button>
            ${isDual ? `<button class="btn" id="sel-main">Select Main</button><button class="btn" id="sel-all">All Zones</button>` : ''}
            <button class="btn" id="op-gradient">Gradient</button>
            <button class="btn" id="op-rotate">Rotate</button>
            <button class="btn" id="op-mirror">Mirror</button>
          </div>
          <div class="slider-row">
            <label><div class="row between muted"><span>Master</span><span class="mono" data-lbl="master">${dev.brightness}%</span></div>
              <input type="range" min="0" max="100" value="${dev.brightness}" id="sl-master"/></label>
            ${isDual ? `
            <label><div class="row between muted"><span>Outer Ring</span><span class="mono" data-lbl="ring">${dev.ring_brightness}%</span></div>
              <input type="range" min="0" max="100" value="${dev.ring_brightness}" id="sl-ring"/></label>
            <label><div class="row between muted"><span>Main Panel</span><span class="mono" data-lbl="main">${dev.main_brightness}%</span></div>
              <input type="range" min="0" max="100" value="${dev.main_brightness}" id="sl-main"/></label>` : ''}
          </div>
        </div>

        <div class="card">
          <div style="font-size:15px;font-weight:600;margin-bottom:12px">Color & Warm White Calibration</div>
          <div class="row" style="margin-bottom:12px">
            <input type="color" id="color-input" value="${esc(this._pickerColor)}" style="width:54px;height:42px;border:none;background:transparent;cursor:pointer"/>
            <div style="flex:1">
              <div style="font-size:13px;font-weight:600">${this._mainSel && !this._selectedSegs.length ? 'Main Panel' : `${this._selectedSegs.length} segment(s)${this._mainSel ? ' + Main' : ''}`}</div>
              <div class="muted mono">${esc(this._pickerColor)}</div>
            </div>
          </div>
          <div class="row" style="gap:6px;margin-bottom:12px">
            ${VIVID_SWATCHES.map((s) => `<button title="${s.name}" data-ww="${s.hex}" style="width:26px;height:26px;border-radius:6px;border:1px solid rgba(255,255,255,0.25);background:${s.hex};cursor:pointer"></button>`).join('')}
          </div>
          <div class="muted" style="font-weight:600">Warm White RGB Swatches (Ring or Main)</div>
          <div class="ww-grid">
            ${WARM_WHITES.map((w) => `<button class="ww" data-ww="${w.hex}" title="${w.name}"><span class="ww-chip" style="background:${w.hex}"></span><span class="mono">${w.k}</span></button>`).join('')}
          </div>
          <div class="muted" style="font-weight:600;margin-top:12px">True Illuminate White (Whole Light)</div>
          <div class="row" style="margin-top:6px">
            ${ILLUMINATE_WHITES.map((w) => `<button class="btn ${dev.color_temp_kelvin === w.kelvin ? 'active' : ''}" data-kelvin="${w.kelvin}" style="padding:5px 9px">${w.label}</button>`).join('')}
          </div>
          ${isDual && (isCloudMode || isHybridMode) ? `<div class="muted" style="margin-top:10px;line-height:1.45">Official Govee API active — Ring segments use <span class="mono">segmentedColorRgb</span> / <span class="mono">segmentedBrightness</span> independently.</div>` : ''}
          ${isDual && dev.protocol_mode === 'standard' ? `<div class="muted" style="margin-top:10px;line-height:1.45">Standard local LAN controls the whole fixture only. Connect your free <strong>Govee API key</strong> in the Devices tab for independent 13-segment ring control and Govee app scenes.</div>` : ''}
          <div class="muted" style="margin-top:14px;font-weight:600">Quick Presets</div>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
            ${this._presets.slice(0, 6).map((p) => `
              <button class="btn row between" data-apply-preset="${esc(p.id)}" style="width:100%;text-align:left">
                <span class="row">${thumbSvg(p.ring_colors, p.main_power === false ? '#1e293b' : p.main_color, 30)}<span>${esc(p.name)}</span></span>
                <span class="muted mono">R:${p.ring_power === false ? 'OFF' : `${p.ring_brightness}%`} M:${p.main_power === false ? 'OFF' : `${p.main_brightness}%`}</span>
              </button>`).join('')}
          </div>
        </div>
      </div>

      <div class="card" style="margin-top:16px">
        <div class="row between">
          <div>
            <div style="font-size:15px;font-weight:600">Govee App Scenes, DIY & Snapshots</div>
            <div class="muted">${scenes.length ? `${scenes.length} official effect(s) synced for ${esc(dev.name)} · Tip: save any custom Ring + Main look as a Snapshot or DIY in the Govee Home app, then click Sync Scenes Now.` : 'Connect your Govee Platform API key in Devices to load your exact Govee Home app dynamic scenes, DIYs & Snapshots.'}</div>
          </div>
          ${scenes.length ? `
          <div class="row">
            <button class="btn ${this._sceneFilter === 'all' ? 'active' : ''}" data-sfilter="all">All (${scenes.length})</button>
            <button class="btn ${this._sceneFilter === 'scene' ? 'active' : ''}" data-sfilter="scene">Scenes (${scenes.filter((s) => (s.kind || 'scene') === 'scene').length})</button>
            <button class="btn ${this._sceneFilter === 'diy' ? 'active' : ''}" data-sfilter="diy">DIY (${scenes.filter((s) => s.kind === 'diy').length})</button>
            <button class="btn ${this._sceneFilter === 'snapshot' ? 'active' : ''}" data-sfilter="snapshot">Snapshots (${scenes.filter((s) => s.kind === 'snapshot').length})</button>
          </div>` : `<button class="btn primary" id="go-devices-cloud">Set API Key</button>`}
        </div>
        ${filteredScenes.length ? `
        <div class="scene-grid">
          ${filteredScenes.map((s) => {
            const active = dev.active_cloud_scene && dev.active_cloud_scene === s.name;
            return `<button class="scene-btn ${active ? 'active' : ''}" data-apply-scene="${esc(s.name)}">
              <span class="scene-kind">${esc(s.kind || 'scene')}</span>
              <span>${esc(s.name)}</span>
            </button>`;
          }).join('')}
        </div>` : scenes.length ? `<div class="muted" style="margin-top:10px">Govee's OpenAPI returned 0 ${esc(this._sceneFilter)} items for ${esc(dev.sku)}. For H60A1, Govee often omits Finger-Sketch/Group DIYs from the API — save your look as a <strong>Snapshot</strong> on the individual light page in the Govee Home app and click <strong>Sync Scenes Now</strong> in Devices.</div>` : ''}
      </div>`;
  }

  _renderPresets() {
    return `
      <div class="preset-grid">
        ${this._presets.map((p) => `
          <div class="card">
            <div class="row" style="align-items:flex-start;margin-bottom:12px">
              ${thumbSvg(p.ring_colors, p.main_color, 56)}
              <div style="flex:1;min-width:0">
                <div style="font-weight:600;font-size:14px">${esc(p.name)}</div>
                <div class="muted" style="margin-top:4px">${esc(p.description || '')}</div>
                <div class="muted mono" style="margin-top:4px">Ring ${p.ring_brightness}% · Main ${p.main_brightness}%</div>
              </div>
            </div>
            <div class="row between">
              <button class="btn primary" data-apply-preset="${esc(p.id)}">Apply to Target</button>
              <button class="btn danger" data-del-preset="${esc(p.id)}">Delete</button>
            </div>
          </div>`).join('')}
      </div>`;
  }

  _renderTimeline() {
    const anim = this._animations.find((a) => a.id === this._activeAnimId) || this._animations[0];
    if (!anim) return `<div class="card">No animations yet.</div>`;
    const dev = this._activeDevice();
    const isCloud = dev && (dev.protocol_mode === 'cloud' || dev.protocol_mode === 'hybrid');
    const isPlaying = this._playback && this._playback.animation_id === anim.id;
    const kf = anim.keyframes[this._activeKfIdx] || anim.keyframes[0];
    return `
      ${isCloud ? `<div class="warn"><strong>Govee Cloud API Rate Limit (~10 commands/min per light):</strong> Rainbow Ring Spin automatically triggers Govee's smooth hardware <strong>Rainbow</strong> scene (1 API call total). Custom timeline fades update every 8 seconds to stay within Govee's limit.</div>` : ''}
      <div class="row between" style="margin-bottom:14px">
        <div class="row">
          ${this._animations.map((a) => `<button class="btn ${a.id === anim.id ? 'active' : ''}" data-pick-anim="${esc(a.id)}">${esc(a.name)}</button>`).join('')}
        </div>
        <div class="row">
          ${isPlaying ? `<button class="btn active" id="stop-anim">Stop Animation</button>` : `<button class="btn primary" id="play-anim">Play on Target Lights</button>`}
          <button class="btn" id="save-anim">Save Animation</button>
        </div>
      </div>
      <div class="card">
        <div class="edit-grid" style="margin-bottom:14px">
          <label><span class="muted">Name</span><input type="text" id="anim-name" value="${esc(anim.name)}"/></label>
          <label><span class="muted">Duration (sec)</span><input type="number" step="0.5" min="1" id="anim-dur" value="${(anim.duration_ms / 1000).toFixed(1)}"/></label>
          <label><span class="muted">FPS</span><input type="number" min="1" max="20" id="anim-fps" value="${anim.fps}"/></label>
          <label><span class="muted">Transition</span>
            <select id="anim-interp">
              <option value="linear" ${anim.interpolation === 'linear' ? 'selected' : ''}>Linear Fade</option>
              <option value="ease" ${anim.interpolation === 'ease' ? 'selected' : ''}>Ease In-Out</option>
              <option value="wave" ${anim.interpolation === 'wave' ? 'selected' : ''}>Wave Shift</option>
              <option value="step" ${anim.interpolation === 'step' ? 'selected' : ''}>Step</option>
            </select>
          </label>
        </div>
        <label class="row" style="margin-bottom:14px;cursor:pointer;font-size:12px">
          <input type="checkbox" id="anim-ring-only" ${anim.ring_only ? 'checked' : ''}/>
          <span><strong>Ring Only</strong> — keep the Main Panel color & ON/OFF completely independent while animating</span>
        </label>
        <div class="muted" style="margin-bottom:8px">Keyframes</div>
        <div class="row" style="margin-bottom:14px">
          ${anim.keyframes.map((k, idx) => `
            <button class="btn ${idx === this._activeKfIdx ? 'active' : ''}" data-pick-kf="${idx}">
              <span class="row">${thumbSvg(k.ring_colors, k.main_color, 26)}<span class="mono">${(k.time_ms / 1000).toFixed(1)}s</span></span>
            </button>`).join('')}
          <button class="btn" id="add-kf">+ Add Keyframe</button>
        </div>
        ${kf ? `
          <div class="edit-grid">
            <label><span class="muted">Ring Fill</span><input type="color" id="kf-ring-col" value="${esc(kf.ring_colors[0] || '#FFB86C')}" style="height:36px;width:100%"/></label>
            <label><span class="muted">Main Panel</span><input type="color" id="kf-main-col" value="${esc(kf.main_color || '#FFB86C')}" style="height:36px;width:100%"/></label>
            <label><span class="muted">Ring Bright (${kf.ring_brightness}%)</span><input type="range" id="kf-rb" min="0" max="100" value="${kf.ring_brightness}"/></label>
            <label><span class="muted">Main Bright (${kf.main_brightness}%)</span><input type="range" id="kf-mb" min="0" max="100" value="${kf.main_brightness}"/></label>
          </div>` : ''}
      </div>`;
  }

  _renderDevices() {
    const ls = this._lanStatus || {};
    const cl = this._cloud || {};
    const cloudReady = Boolean(cl.configured);
    return `
      <div class="card" style="margin-bottom:14px">
        <div class="row between" style="margin-bottom:8px">
          <div>
            <div style="font-size:15px;font-weight:700">Govee Platform API (Official)</div>
            <div class="muted">Enables official 13-segment ring control, real device names, and Govee Home app Scenes, DIYs & Snapshots — works across VLANs.</div>
          </div>
          ${cloudReady ? `
          <div class="row">
            <button class="btn primary" id="cloud-sync-btn" ${this._cloudBusy ? 'disabled' : ''}>${this._cloudBusy ? 'Syncing...' : 'Sync Scenes Now'}</button>
            <button class="btn danger" id="cloud-disconnect-btn" ${this._cloudBusy ? 'disabled' : ''}>Disconnect</button>
          </div>` : ''}
        </div>
        ${cl.last_error ? `<div class="warn" style="margin-bottom:10px">${esc(cl.last_error)}</div>` : ''}
        ${cloudReady ? `
          <div class="ok-banner row between">
            <span>Connected · <strong>${cl.device_count || 0}</strong> device(s) · <strong>${cl.scene_count || 0}</strong> scene(s)/DIY(s) synced${cl.last_sync ? ` · Last sync ${esc(new Date(cl.last_sync).toLocaleTimeString())}` : ''}</span>
            <span class="muted mono">API key stored server-side</span>
          </div>
        ` : `
          <div class="row" style="align-items:stretch">
            <input type="password" id="govee-api-key" autocomplete="off" placeholder="Paste your Govee API key..." style="flex:1;min-width:200px"/>
            <button class="btn primary" id="cloud-connect-btn" ${this._cloudBusy ? 'disabled' : ''}>${this._cloudBusy ? 'Connecting...' : 'Connect & Sync'}</button>
          </div>
          <div class="muted" style="margin-top:8px">
            Get a free key in the Govee Home app: <strong>Profile → Settings (or About Us) → Apply for API Key</strong>. Your key is sent only to Home Assistant over your signed-in session and is never shown back here.
          </div>
        `}
      </div>

      <div class="row between" style="margin-bottom:12px">
        <div class="muted mono">
          Local LAN Port 4002: ${ls.listen_bound ? 'Listening' : 'Busy/Blocked'} · Sent: ${ls.packets_sent || 0}${ls.last_cmd ? ` (${esc(ls.last_cmd)})` : ''}${ls.last_sent_to ? ` → ${esc(ls.last_sent_to)}` : ''}
        </div>
        <div class="row">
          <button class="btn" id="scan-lan" ${this._scanning ? 'disabled' : ''}>${this._scanning ? 'Scanning...' : 'Scan LAN'}</button>
          <button class="btn primary" id="toggle-add-dev">Add Device by IP</button>
        </div>
      </div>

      ${ls.last_error ? `<div class="warn">${esc(ls.last_error)}</div>` : ''}

      ${this._showAddDevice ? `
        <div class="card" style="margin-bottom:14px">
          <div style="font-weight:600;font-size:13px;margin-bottom:10px">Add Govee Light Manually</div>
          <div class="edit-grid">
            <label><span class="muted">Name</span><input type="text" id="nd-name" placeholder="Kitchen Ceiling"/></label>
            <label><span class="muted">SKU</span><input type="text" id="nd-sku" value="H60A1"/></label>
            <label><span class="muted">IPv4 Address</span><input type="text" id="nd-ip" placeholder="192.168.1.50"/></label>
            <label><span class="muted">Layout</span>
              <select id="nd-layout">
                <option value="ceiling_ring_main">H60A1 Ring + Main</option>
                <option value="strip">RGBIC Strip</option>
                <option value="bar">Light Bar</option>
                <option value="bulb">Bulb</option>
              </select>
            </label>
            <label><span class="muted">Protocol</span>
              <select id="nd-proto">
                <option value="standard" selected>Standard JSON (Local Whole Light)</option>
                <option value="ptReal">ptReal (Experimental Local)</option>
                <option value="razer">Razer Stream (Experimental Local)</option>
              </select>
            </label>
          </div>
          <div class="row" style="margin-top:12px">
            <button class="btn primary" id="save-new-dev">Save Device</button>
            <button class="btn" id="cancel-new-dev">Cancel</button>
          </div>
        </div>` : ''}

      ${this._devices.length === 0 ? this._renderEmptyState() : `
        <div class="dev-list">
          ${this._devices.map((d) => {
            const editing = this._editingDevId === d.id;
            const hasCloud = Boolean(d.cloud_device_id);
            const hasIp = Boolean(d.ip);
            return `
              <div class="dev-row">
                <div class="row between">
                  <div class="row">
                    ${thumbSvg(d.segments, d.main_power === false ? '#1e293b' : d.main_color, 36)}
                    <div>
                      <div style="font-weight:600;font-size:14px">${esc(d.name)}</div>
                      <div class="muted mono">${esc(d.sku)} · ${hasIp ? `${esc(d.ip)}:${d.port}` : 'Cloud Only'} · ${d.segment_count} segs${hasCloud ? ` · ${(d.cloud_scenes || []).length} scenes` : ''}</div>
                    </div>
                  </div>
                  <div class="row">
                    <button class="btn" data-test-dev="${esc(d.id)}">Test</button>
                    ${hasIp ? `<button class="btn ${d.lan_enabled ? 'active' : 'warnbtn'}" data-lan="${esc(d.id)}">${d.lan_enabled ? 'LAN On' : 'LAN Off'}</button>` : ''}
                    <button class="btn" data-edit-dev="${esc(d.id)}">${editing ? 'Close' : 'Edit'}</button>
                  </div>
                </div>
                <div class="row between">
                  <select data-proto="${esc(d.id)}" style="width:auto">
                    ${hasCloud ? `
                      <option value="hybrid" ${d.protocol_mode === 'hybrid' ? 'selected' : ''}>Hybrid (Official Cloud Segments + Local LAN)</option>
                      <option value="cloud" ${d.protocol_mode === 'cloud' ? 'selected' : ''}>Official Cloud API (All Controls)</option>
                    ` : ''}
                    <option value="standard" ${d.protocol_mode === 'standard' ? 'selected' : ''}>Standard JSON (Local Whole Light)</option>
                    <option value="ptReal" ${d.protocol_mode === 'ptReal' ? 'selected' : ''}>ptReal (Experimental Local)</option>
                    <option value="razer" ${d.protocol_mode === 'razer' ? 'selected' : ''}>Razer Stream (Experimental Local)</option>
                  </select>
                  <button class="btn danger" data-del-dev="${esc(d.id)}">Remove</button>
                </div>
                ${editing ? `
                  <div class="edit-grid" style="padding-top:10px;border-top:1px solid var(--divider-color,#2b3548)">
                    <label><span class="muted">Name</span><input type="text" data-ed-name="${esc(d.id)}" value="${esc(d.name)}"/></label>
                    <label><span class="muted">IP Address (optional for Cloud)</span><input type="text" data-ed-ip="${esc(d.id)}" value="${esc(d.ip || '')}"/></label>
                    <label><span class="muted">SKU</span><input type="text" data-ed-sku="${esc(d.id)}" value="${esc(d.sku)}"/></label>
                    <label><span class="muted">Segments</span><input type="number" min="1" max="40" data-ed-segs="${esc(d.id)}" value="${d.segment_count}"/></label>
                    <label><span class="muted">Main Zone Order</span>
                      <select data-ed-pos="${esc(d.id)}">
                        <option value="last" ${(d.main_zone_position || 'last') === 'last' ? 'selected' : ''}>Last (H60A1 default)</option>
                        <option value="first" ${d.main_zone_position === 'first' ? 'selected' : ''}>First (alternate)</option>
                      </select>
                    </label>
                    <div style="display:flex;align-items:flex-end">
                      <button class="btn primary" data-save-edit="${esc(d.id)}">Save Changes</button>
                    </div>
                  </div>` : ''}
              </div>`;
          }).join('')}
        </div>`}
    `;
  }

  _render() {
    const body =
      this._tab === 'studio'
        ? this._renderStudio()
        : this._tab === 'presets'
        ? this._renderPresets()
        : this._tab === 'timeline'
        ? this._renderTimeline()
        : this._renderDevices();

    this.shadowRoot.innerHTML = `
      <style>${this._styles()}</style>
      <div class="header">
        <div class="title">Govee Studio</div>
        <div class="tabs">
          <button class="tab ${this._tab === 'studio' ? 'active' : ''}" data-tab="studio">Studio</button>
          <button class="tab ${this._tab === 'timeline' ? 'active' : ''}" data-tab="timeline">Timeline</button>
          <button class="tab ${this._tab === 'presets' ? 'active' : ''}" data-tab="presets">Presets</button>
          <button class="tab ${this._tab === 'devices' ? 'active' : ''}" data-tab="devices">Devices</button>
        </div>
      </div>
      <div class="wrap">${body}</div>
      ${this._toast ? `<div class="toast">${esc(this._toast)}</div>` : ''}
    `;
    this._bindEvents();
  }

  _bindEvents() {
    const sr = this.shadowRoot;
    sr.querySelectorAll('[data-tab]').forEach((el) =>
      el.addEventListener('click', () => {
        this._tab = el.dataset.tab;
        this._render();
      })
    );
    const runScan = async () => {
      this._scanning = true;
      this._render();
      try {
        const res = await this._api('POST', 'scan', {});
        this._devices = res.devices || this._devices;
        this._lanStatus = res.lan_status || this._lanStatus;
        if (!this._activeId && this._devices[0]) this._activeId = this._devices[0].id;
        const found = (res.discovered || []).length;
        this._notify(
          found > 0
            ? `Found ${found} light(s) (${res.added || 0} new, ${res.updated || 0} updated).`
            : res.lan_status?.last_error
            ? res.lan_status.last_error
            : 'No scan replies on port 4002. Check LAN Control in the Govee app or add your IPs manually.'
        );
      } catch (err) {
        this._notify(`Scan failed: ${err?.message || err}`);
      } finally {
        this._scanning = false;
        this._render();
      }
    };
    sr.querySelector('#scan-lan')?.addEventListener('click', runScan);
    sr.querySelector('#empty-scan')?.addEventListener('click', runScan);
    sr.querySelector('#empty-add')?.addEventListener('click', () => {
      this._tab = 'devices';
      this._showAddDevice = true;
      this._render();
    });

    sr.querySelector('#enable-lan-now')?.addEventListener('click', () => {
      const d = this._activeDevice();
      if (d) this._pushState([d.id], { lan_enabled: true });
    });
    sr.querySelector('#go-devices-cloud')?.addEventListener('click', () => {
      this._tab = 'devices';
      this._render();
    });
    sr.querySelectorAll('[data-sfilter]').forEach((el) =>
      el.addEventListener('click', () => {
        this._sceneFilter = el.dataset.sfilter;
        this._render();
      })
    );
    sr.querySelectorAll('[data-apply-scene]').forEach((el) =>
      el.addEventListener('click', async () => {
        const ids = this._targetIds();
        if (!ids.length) return;
        const name = el.dataset.applyScene;
        let okCount = 0;
        let lastErr = '';
        for (const id of ids) {
          try {
            const res = await this._api('POST', `devices/${id}/scene`, { name });
            const target = this._devices.find((x) => x.id === id);
            if (target && res?.device) Object.assign(target, res.device);
            if (res?.cloud) this._cloud = res.cloud;
            okCount += 1;
          } catch (err) {
            lastErr = err?.message || String(err);
          }
        }
        this._notify(okCount ? `Activated "${name}" on ${okCount} light(s)` : `Scene failed: ${lastErr}`);
      })
    );

    sr.querySelectorAll('[data-pick-dev]').forEach((el) =>
      el.addEventListener('click', () => {
        this._activeId = el.dataset.pickDev;
        const d = this._activeDevice();
        this._selectedSegs = Array.from({ length: d?.segment_count || 13 }, (_, i) => i);
        this._mainSel = d?.protocol_mode === 'standard' || d?.layout_type === 'bulb';
        this._pickerColor = d?.main_color || d?.segments?.[0] || '#FFB86C';
        this._render();
      })
    );
    sr.querySelector('#sync-both')?.addEventListener('click', () => {
      this._syncBoth = !this._syncBoth;
      this._render();
    });
    sr.querySelector('#toggle-power')?.addEventListener('click', () => {
      const d = this._activeDevice();
      if (d) this._pushState(this._targetIds(), { power: !d.power });
    });
    sr.querySelector('#toggle-ring-power')?.addEventListener('click', () => {
      const d = this._activeDevice();
      if (d) {
        const next = d.ring_power === false;
        this._pushState(this._targetIds(), { power: true, ring_power: next });
      }
    });
    sr.querySelector('#toggle-main-power')?.addEventListener('click', () => {
      const d = this._activeDevice();
      if (d) {
        const next = d.main_power === false;
        this._pushState(this._targetIds(), { power: true, main_power: next });
      }
    });
    sr.querySelector('#op-rainbow')?.addEventListener('click', () => {
      const d = this._activeDevice();
      if (!d) return;
      const segs = Array.from({ length: d.segment_count || 13 }, (_, i) => RAINBOW_RING[i % RAINBOW_RING.length]);
      this._pushState(this._targetIds(), { power: true, ring_power: true, segments: segs });
    });
    sr.querySelector('#spin-rainbow')?.addEventListener('click', async () => {
      const d = this._activeDevice();
      if (!d) return;
      const isCloud = d.protocol_mode === 'cloud' || d.protocol_mode === 'hybrid';
      const hasRainbowScene = (d.cloud_scenes || []).some((s) => String(s.name || '').toLowerCase() === 'rainbow');
      if (isCloud && hasRainbowScene) {
        const ids = this._targetIds();
        try {
          for (const id of ids) {
            const res = await this._api('POST', `devices/${id}/scene`, { name: 'Rainbow' });
            const target = this._devices.find((x) => x.id === id);
            if (target && res?.device) Object.assign(target, res.device);
          }
          this._notify('Started Govee Rainbow scene (smooth hardware animation).');
        } catch (err) {
          this._notify(`Rainbow scene failed: ${err?.message || err}`);
        }
        return;
      }
      const anim = this._animations.find((a) => a.id === 'anim_rainbow_spin') || this._animations[0];
      if (!anim) return;
      try {
        const res = await this._api('POST', `animations/${anim.id}/play`, { device_ids: this._targetIds() });
        this._playback = res.playback;
        this._notify(`Playing "${anim.name}"`);
      } catch (err) {
        this._notify(`Failed: ${err?.message || err}`);
      }
    });
    sr.querySelector('#stop-anim-inline')?.addEventListener('click', async () => {
      try {
        await this._api('POST', 'animations/stop', {});
        this._playback = null;
        this._notify('Stopped animation');
      } catch (err) {
        this._notify(`Stop failed: ${err?.message || err}`);
      }
    });
    sr.querySelectorAll('[data-test-dev]').forEach((el) =>
      el.addEventListener('click', async () => {
        try {
          const res = await this._api('POST', `devices/${el.dataset.testDev}/test`, {});
          if (res?.lan_status) this._lanStatus = res.lan_status;
          if (res?.cloud) this._cloud = res.cloud;
          this._notify(
            res.mode === 'cloud'
              ? 'Sent official Cloud API ring test (pink & cyan alternating segments).'
              : res.sent
              ? `Sent test UDP command to ${res.target}.`
              : `Test failed: ${res.error || 'socket unavailable'}`
          );
        } catch (err) {
          this._notify(`Test failed: ${err?.message || err}`);
        }
      })
    );

    sr.querySelectorAll('[data-seg]').forEach((el) =>
      el.addEventListener('click', (e) => {
        const i = Number(el.dataset.seg);
        if (e.shiftKey) {
          this._selectedSegs = this._selectedSegs.includes(i)
            ? this._selectedSegs.filter((x) => x !== i)
            : [...this._selectedSegs, i];
        } else {
          this._selectedSegs = [i];
          this._mainSel = false;
        }
        const d = this._activeDevice();
        if (d?.segments[i]) this._pickerColor = d.segments[i];
        this._render();
      })
    );
    sr.querySelector('[data-main]')?.addEventListener('click', () => {
      this._mainSel = true;
      this._selectedSegs = [];
      const d = this._activeDevice();
      if (d?.main_color) this._pickerColor = d.main_color;
      this._render();
    });
    sr.querySelector('#sel-ring')?.addEventListener('click', () => {
      const d = this._activeDevice();
      this._selectedSegs = Array.from({ length: d?.segment_count || 13 }, (_, i) => i);
      this._mainSel = false;
      this._render();
    });
    sr.querySelector('#sel-main')?.addEventListener('click', () => {
      this._selectedSegs = [];
      this._mainSel = true;
      this._render();
    });
    sr.querySelector('#sel-all')?.addEventListener('click', () => {
      const d = this._activeDevice();
      this._selectedSegs = Array.from({ length: d?.segment_count || 13 }, (_, i) => i);
      this._mainSel = true;
      this._render();
    });

    const applyColor = (hex) => {
      const d = this._activeDevice();
      if (!d) return;
      this._pickerColor = hex.toUpperCase();
      const patch = { power: true };
      if (this._selectedSegs.length) {
        const next = [...d.segments];
        for (const idx of this._selectedSegs) if (idx < next.length) next[idx] = this._pickerColor;
        patch.segments = next;
      }
      if (this._mainSel || d.layout_type === 'bulb') patch.main_color = this._pickerColor;
      this._pushState(this._targetIds(), patch);
    };

    sr.querySelector('#color-input')?.addEventListener('change', (e) => applyColor(e.target.value));
    sr.querySelectorAll('[data-ww]').forEach((el) => el.addEventListener('click', () => applyColor(el.dataset.ww)));
    sr.querySelectorAll('[data-kelvin]').forEach((el) =>
      el.addEventListener('click', () => {
        const k = Number(el.dataset.kelvin);
        if (k) this._pushState(this._targetIds(), { power: true, color_temp_kelvin: k });
      })
    );

    sr.querySelector('#op-rotate')?.addEventListener('click', () => {
      const d = this._activeDevice();
      if (!d || d.segments.length < 2) return;
      this._pushState(this._targetIds(), { segments: [d.segments[d.segments.length - 1], ...d.segments.slice(0, -1)] });
    });
    sr.querySelector('#op-mirror')?.addEventListener('click', () => {
      const d = this._activeDevice();
      if (!d) return;
      const next = [...d.segments];
      for (let i = 0; i < Math.floor(next.length / 2); i++) next[next.length - 1 - i] = next[i];
      this._pushState(this._targetIds(), { segments: next });
    });
    sr.querySelector('#op-gradient')?.addEventListener('click', () => {
      const d = this._activeDevice();
      if (!d || d.segments.length < 2) return;
      const a = d.segments[0];
      const b = this._pickerColor === a ? '#03A9F4' : this._pickerColor;
      const next = d.segments.map((_, i) => lerpHex(a, b, i / (d.segments.length - 1)));
      this._pushState(this._targetIds(), { segments: next });
    });
    const wireSlider = (id, lblKey, field) => {
      const sl = sr.querySelector(`#${id}`);
      if (!sl) return;
      sl.addEventListener('input', (e) => {
        const lbl = sr.querySelector(`[data-lbl="${lblKey}"]`);
        if (lbl) lbl.textContent = `${e.target.value}%`;
      });
      sl.addEventListener('change', (e) =>
        this._pushState(this._targetIds(), { [field]: Number(e.target.value) })
      );
    };
    wireSlider('sl-master', 'master', 'brightness');
    wireSlider('sl-ring', 'ring', 'ring_brightness');
    wireSlider('sl-main', 'main', 'main_brightness');

    sr.querySelector('#save-preset-btn')?.addEventListener('click', () => {
      this._showSavePreset = !this._showSavePreset;
      this._render();
    });
    sr.querySelector('#cancel-save-preset')?.addEventListener('click', () => {
      this._showSavePreset = false;
      this._render();
    });
    sr.querySelector('#confirm-save-preset')?.addEventListener('click', async () => {
      const d = this._activeDevice();
      if (!d) return;
      const name = (sr.querySelector('#preset-name-input')?.value || '').trim();
      if (!name) {
        this._notify('Please enter a name for the preset.');
        return;
      }
      try {
        const created = await this._api('POST', 'presets', {
          name,
          category: 'static',
          layout_type: d.layout_type,
          ring_colors: d.segments,
          main_color: d.main_color,
          ring_brightness: d.ring_brightness,
          main_brightness: d.main_brightness,
          ring_power: d.ring_power !== false,
          main_power: d.main_power !== false,
        });
        this._presets.unshift(created);
        this._showSavePreset = false;
        this._notify(`Saved preset "${name}"`);
      } catch (err) {
        this._notify(`Save preset failed: ${err?.message || err}`);
      }
    });

    sr.querySelectorAll('[data-apply-preset]').forEach((el) =>
      el.addEventListener('click', async () => {
        try {
          const res = await this._api('POST', `presets/${el.dataset.applyPreset}/apply`, { device_ids: this._targetIds() });
          this._devices = res.devices || this._devices;
          if (res?.cloud) this._cloud = res.cloud;
          this._notify('Applied preset');
        } catch (err) {
          this._notify(`Apply preset failed: ${err?.message || err}`);
        }
      })
    );
    sr.querySelectorAll('[data-del-preset]').forEach((el) =>
      el.addEventListener('click', async () => {
        try {
          await this._api('DELETE', `presets/${el.dataset.delPreset}`);
          this._presets = this._presets.filter((p) => p.id !== el.dataset.delPreset);
          this._render();
        } catch (err) {
          this._notify(`Delete preset failed: ${err?.message || err}`);
        }
      })
    );

    // Timeline events
    sr.querySelectorAll('[data-pick-anim]').forEach((el) =>
      el.addEventListener('click', () => {
        this._activeAnimId = el.dataset.pickAnim;
        this._activeKfIdx = 0;
        this._render();
      })
    );
    sr.querySelectorAll('[data-pick-kf]').forEach((el) =>
      el.addEventListener('click', () => {
        this._activeKfIdx = Number(el.dataset.pickKf);
        this._render();
      })
    );
    const getAnim = () => this._animations.find((a) => a.id === this._activeAnimId) || this._animations[0];
    sr.querySelector('#add-kf')?.addEventListener('click', () => {
      const a = getAnim();
      if (!a) return;
      const last = a.keyframes[a.keyframes.length - 1] || {
        ring_colors: ['#FFB86C'], main_color: '#FFB86C', ring_brightness: 80, main_brightness: 80,
      };
      a.keyframes.push({
        ...JSON.parse(JSON.stringify(last)),
        id: `kf_${Date.now()}`,
        time_ms: Math.min(a.duration_ms - 100, a.keyframes.length * 1500),
      });
      this._activeKfIdx = a.keyframes.length - 1;
      this._render();
    });
    sr.querySelector('#kf-ring-col')?.addEventListener('change', (e) => {
      const a = getAnim();
      const kf = a?.keyframes[this._activeKfIdx];
      if (kf) kf.ring_colors = kf.ring_colors.map(() => e.target.value.toUpperCase());
      this._render();
    });
    sr.querySelector('#kf-main-col')?.addEventListener('change', (e) => {
      const a = getAnim();
      const kf = a?.keyframes[this._activeKfIdx];
      if (kf) kf.main_color = e.target.value.toUpperCase();
      this._render();
    });
    sr.querySelector('#kf-rb')?.addEventListener('change', (e) => {
      const a = getAnim();
      const kf = a?.keyframes[this._activeKfIdx];
      if (kf) kf.ring_brightness = Number(e.target.value);
      this._render();
    });
    sr.querySelector('#kf-mb')?.addEventListener('change', (e) => {
      const a = getAnim();
      const kf = a?.keyframes[this._activeKfIdx];
      if (kf) kf.main_brightness = Number(e.target.value);
      this._render();
    });
    sr.querySelector('#save-anim')?.addEventListener('click', async () => {
      const a = getAnim();
      if (!a) return;
      a.name = sr.querySelector('#anim-name')?.value || a.name;
      a.duration_ms = Math.max(1000, Math.round(Number(sr.querySelector('#anim-dur')?.value || 6) * 1000));
      a.fps = Number(sr.querySelector('#anim-fps')?.value || 8);
      a.interpolation = sr.querySelector('#anim-interp')?.value || 'wave';
      a.ring_only = Boolean(sr.querySelector('#anim-ring-only')?.checked);
      try {
        await this._api('POST', 'animations', a);
        this._notify(`Saved "${a.name}"`);
      } catch (err) {
        this._notify(`Save animation failed: ${err?.message || err}`);
      }
    });
    sr.querySelector('#play-anim')?.addEventListener('click', async () => {
      const a = getAnim();
      if (!a) return;
      try {
        const res = await this._api('POST', `animations/${a.id}/play`, { device_ids: this._targetIds() });
        if (res?.playback?.mode === 'cloud_scene') {
          this._playback = null;
          this._notify('Started native Govee Rainbow scene (1 API call — zero rate-limit loop).');
        } else {
          this._playback = res.playback;
          this._notify(`Playing "${a.name}"`);
        }
      } catch (err) {
        this._notify(`Play failed: ${err?.message || err}`);
      }
    });
    sr.querySelector('#stop-anim')?.addEventListener('click', async () => {
      try {
        await this._api('POST', 'animations/stop', {});
        this._playback = null;
        this._notify('Stopped animation');
      } catch (err) {
        this._notify(`Stop failed: ${err?.message || err}`);
      }
    });

    // Cloud API events
    sr.querySelector('#cloud-connect-btn')?.addEventListener('click', async () => {
      const inp = sr.querySelector('#govee-api-key');
      const apiKey = (inp?.value || '').trim();
      if (!apiKey) {
        this._notify('Please paste your Govee API key first.');
        return;
      }
      this._cloudBusy = true;
      this._render();
      try {
        const res = await this._api('POST', 'cloud', { api_key: apiKey });
        if (inp) inp.value = '';
        this._devices = res.devices || this._devices;
        this._cloud = res.cloud || this._cloud;
        if (!this._activeId && this._devices[0]) this._activeId = this._devices[0].id;
        this._notify(`Connected! Synced ${res.added + res.updated} device(s) & ${res.scenes_total || 0} scene(s).`);
      } catch (err) {
        this._notify(`Cloud API error: ${err?.message || err}`);
      } finally {
        this._cloudBusy = false;
        this._render();
      }
    });
    sr.querySelector('#cloud-sync-btn')?.addEventListener('click', async () => {
      this._cloudBusy = true;
      this._render();
      try {
        const res = await this._api('POST', 'cloud/sync', {});
        this._devices = res.devices || this._devices;
        this._cloud = res.cloud || this._cloud;
        this._notify(`Synced ${res.added + res.updated} device(s) & ${res.scenes_total || 0} scene(s).`);
      } catch (err) {
        this._notify(`Sync failed: ${err?.message || err}`);
      } finally {
        this._cloudBusy = false;
        this._render();
      }
    });
    sr.querySelector('#cloud-disconnect-btn')?.addEventListener('click', async () => {
      this._cloudBusy = true;
      this._render();
      try {
        const res = await this._api('DELETE', 'cloud');
        this._devices = res.devices || this._devices;
        this._cloud = res.cloud || { configured: false };
        this._notify('Disconnected Govee Platform API key.');
      } catch (err) {
        this._notify(`Disconnect failed: ${err?.message || err}`);
      } finally {
        this._cloudBusy = false;
        this._render();
      }
    });

    // Devices events
    sr.querySelector('#toggle-add-dev')?.addEventListener('click', () => {
      this._showAddDevice = !this._showAddDevice;
      this._render();
    });
    sr.querySelector('#cancel-new-dev')?.addEventListener('click', () => {
      this._showAddDevice = false;
      this._render();
    });
    sr.querySelector('#save-new-dev')?.addEventListener('click', async () => {
      const payload = {
        name: sr.querySelector('#nd-name')?.value || 'Govee Light',
        sku: sr.querySelector('#nd-sku')?.value || 'H60A1',
        ip: sr.querySelector('#nd-ip')?.value || '',
        layout_type: sr.querySelector('#nd-layout')?.value || 'ceiling_ring_main',
        protocol_mode: sr.querySelector('#nd-proto')?.value || 'standard',
        lan_enabled: true,
      };
      try {
        const dev = await this._api('POST', 'devices', payload);
        this._devices.push(dev);
        if (!this._activeId) this._activeId = dev.id;
        this._showAddDevice = false;
        this._notify(`Added ${dev.name} (${dev.ip})`);
      } catch (err) {
        this._notify(`Error: ${err?.message || err}`);
      }
    });
    sr.querySelectorAll('[data-edit-dev]').forEach((el) =>
      el.addEventListener('click', () => {
        const id = el.dataset.editDev;
        this._editingDevId = this._editingDevId === id ? '' : id;
        this._render();
      })
    );
    sr.querySelectorAll('[data-save-edit]').forEach((el) =>
      el.addEventListener('click', async () => {
        const id = el.dataset.saveEdit;
        const name = sr.querySelector(`[data-ed-name="${id}"]`)?.value;
        const ip = sr.querySelector(`[data-ed-ip="${id}"]`)?.value;
        const sku = sr.querySelector(`[data-ed-sku="${id}"]`)?.value;
        const segment_count = Number(sr.querySelector(`[data-ed-segs="${id}"]`)?.value || 13);
        const main_zone_position = sr.querySelector(`[data-ed-pos="${id}"]`)?.value || 'last';
        try {
          const res = await this._api('PUT', `devices/${id}`, { name, ip, sku, segment_count, main_zone_position });
          const dev = this._devices.find((d) => d.id === id);
          if (dev) Object.assign(dev, res.device || res);
          this._editingDevId = '';
          this._notify(`Updated ${name}`);
        } catch (err) {
          this._notify(`Save failed: ${err?.message || err}`);
        }
      })
    );
    sr.querySelectorAll('[data-lan]').forEach((el) =>
      el.addEventListener('click', async () => {
        const d = this._devices.find((x) => x.id === el.dataset.lan);
        if (!d) return;
        const prev = d.lan_enabled;
        d.lan_enabled = !d.lan_enabled;
        try {
          await this._api('PUT', `devices/${d.id}`, { lan_enabled: d.lan_enabled });
          this._notify(`${d.name} LAN ${d.lan_enabled ? 'On' : 'Off'}`);
        } catch (err) {
          d.lan_enabled = prev;
          this._notify(`Failed: ${err?.message || err}`);
        }
      })
    );
    sr.querySelectorAll('[data-proto]').forEach((el) =>
      el.addEventListener('change', async () => {
        const d = this._devices.find((x) => x.id === el.dataset.proto);
        if (!d) return;
        const prev = d.protocol_mode;
        d.protocol_mode = el.value;
        try {
          const res = await this._api('PUT', `devices/${d.id}`, { protocol_mode: el.value });
          if (res?.cloud) this._cloud = res.cloud;
          this._notify(`Protocol set to ${el.value}`);
        } catch (err) {
          d.protocol_mode = prev;
          this._notify(`Failed: ${err?.message || err}`);
        }
      })
    );
    sr.querySelectorAll('[data-del-dev]').forEach((el) =>
      el.addEventListener('click', async () => {
        try {
          await this._api('DELETE', `devices/${el.dataset.delDev}`);
          this._devices = this._devices.filter((d) => d.id !== el.dataset.delDev);
          if (this._activeId === el.dataset.delDev) this._activeId = this._devices[0]?.id || '';
          this._render();
        } catch (err) {
          this._notify(`Remove failed: ${err?.message || err}`);
        }
      })
    );
  }
}

if (!customElements.get('govee-studio-panel')) {
  customElements.define('govee-studio-panel', GoveeStudioPanel);
}
