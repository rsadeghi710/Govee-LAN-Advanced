/* Govee Studio — Native Home Assistant Custom Sidebar Panel (Zero-Build Web Component) */

const WARM_WHITES = [
  { k: '2.2k', name: 'Candlelight', hex: '#FF9338' },
  { k: '2.5k', name: 'Soft Amber', hex: '#FFA64D' },
  { k: '2.7k', name: 'Warm White', hex: '#FFB86C' },
  { k: '3.0k', name: 'Halogen', hex: '#FFC98B' },
  { k: '3.5k', name: 'Neutral', hex: '#FFDDB0' },
  { k: '4.0k', name: 'Crisp', hex: '#FFECD2' },
  { k: '5.0k', name: 'Daylight', hex: '#FFF6E8' },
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
    this._lanStatus = { available: true, last_error: null };
    this._activeId = '';
    this._syncBoth = false;
    this._selectedSegs = Array.from({ length: 13 }, (_, i) => i);
    this._mainSel = false;
    this._pickerColor = '#FFB86C';
    this._toast = '';
    this._saveTimer = null;
    this._activeAnimId = '';
    this._activeKfIdx = 0;
    this._showAddDevice = false;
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
    }, 2800);
  }

  async _bootstrap() {
    try {
      const res = await this._api('GET', 'bootstrap');
      this._devices = res.devices || [];
      this._presets = res.presets || [];
      this._animations = res.animations || [];
      this._playback = res.playback || null;
      this._lanStatus = res.lan_status || {};
      this._activeId = this._devices[0]?.id || '';
      this._activeAnimId = this._animations[0]?.id || '';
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
      if (ids.includes(dev.id)) Object.assign(dev, patch);
    }
    this._render();
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(async () => {
      for (const id of ids) {
        try {
          await this._api('PUT', `devices/${id}`, patch);
        } catch (err) {
          this._notify(`Update failed: ${err?.message || err}`);
        }
      }
    }, 80);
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
        gap: 12px;
        padding: 12px 20px;
        background: var(--app-header-background-color, var(--card-background-color, #1c2331));
        border-bottom: 1px solid var(--divider-color, #2b3548);
        position: sticky; top: 0; z-index: 20;
      }
      .title { font-size: 18px; font-weight: 600; display: flex; align-items: center; gap: 10px; }
      .tabs { display: flex; gap: 6px; flex-wrap: wrap; }
      .tab {
        border: 1px solid transparent;
        background: transparent;
        color: var(--secondary-text-color, #94a3b8);
        padding: 7px 14px;
        border-radius: 8px;
        cursor: pointer;
        font-size: 13px;
        font-weight: 500;
      }
      .tab.active {
        background: rgba(3, 169, 244, 0.16);
        color: #03a9f4;
        border-color: rgba(3, 169, 244, 0.35);
      }
      .wrap { max-width: 1280px; margin: 0 auto; padding: 20px; }
      .grid { display: grid; grid-template-columns: 1.3fr 1fr; gap: 20px; }
      @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
      .card {
        background: var(--card-background-color, #1c2331);
        border: 1px solid var(--divider-color, #2b3548);
        border-radius: 12px;
        padding: 18px;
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
      }
      .btn.primary { background: #03a9f4; border-color: #03a9f4; color: #fff; }
      .btn.active { border-color: #03a9f4; background: rgba(3,169,244,0.16); color: #38bdf8; }
      .btn.danger { color: #f87171; }
      .muted { color: var(--secondary-text-color, #94a3b8); font-size: 12px; }
      .mono { font-family: ui-monospace, SFMono-Regular, monospace; font-variant-numeric: tabular-nums; }
      .stage {
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        padding: 18px; margin: 14px 0; border-radius: 12px;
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
      input[type="text"], input[type="number"], select {
        width: 100%; padding: 7px 10px; border-radius: 8px;
        border: 1px solid var(--divider-color, #334155);
        background: var(--secondary-background-color, #0f172a);
        color: var(--primary-text-color, #f1f5f9);
        font-size: 12px;
      }
      .preset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
      .toast {
        position: fixed; bottom: 18px; right: 18px; z-index: 50;
        background: #0284c7; color: #fff; padding: 10px 14px; border-radius: 8px;
        font-size: 12px; font-weight: 500; box-shadow: 0 8px 24px rgba(0,0,0,0.3);
      }
      table { width: 100%; border-collapse: collapse; font-size: 12px; }
      th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--divider-color, #2b3548); }
      .strip-segs { display: grid; grid-template-columns: repeat(auto-fit, minmax(26px, 1fr)); gap: 6px; width: 100%; }
      .strip-seg { height: 48px; border-radius: 6px; border: 2px solid transparent; cursor: pointer; }
      .strip-seg.sel { border-color: #03a9f4; }
    `;
  }

  _renderStudio() {
    const dev = this._activeDevice();
    if (!dev) return `<div class="card">No devices registered. Open Devices and click Scan LAN.</div>`;
    const isDual = dev.layout_type === 'ceiling_ring_main';
    const segs = dev.segments || [];
    const count = segs.length || 13;

    let visualizer = '';
    if (isDual) {
      const step = 360 / count;
      const gap = count > 1 ? 2.4 : 0;
      const paths = segs.map((c, i) => {
        const sel = this._selectedSegs.includes(i);
        return `<path data-seg="${i}" d="${arcPath(160, 160, 102, 134, i * step + gap / 2, (i + 1) * step - gap / 2)}"
          fill="${dev.power ? esc(c) : '#334155'}" fill-opacity="${dev.power ? Math.max(0.25, dev.ring_brightness / 100) : 0.4}"
          stroke="${sel ? '#03A9F4' : 'rgba(15,23,42,0.5)'}" stroke-width="${sel ? 3 : 1}" style="cursor:pointer"/>`;
      }).join('');
      visualizer = `
        <svg viewBox="0 0 320 320" width="300" height="300">
          <circle cx="160" cy="160" r="142" fill="#0f172a" stroke="#334155" stroke-width="2"/>
          ${paths}
          <circle data-main="1" cx="160" cy="160" r="88"
            fill="${dev.power ? esc(dev.main_color) : '#334155'}"
            fill-opacity="${dev.power ? Math.max(0.25, dev.main_brightness / 100) : 0.4}"
            stroke="${this._mainSel ? '#03A9F4' : 'rgba(15,23,42,0.5)'}" stroke-width="${this._mainSel ? 3.5 : 1.5}" style="cursor:pointer"/>
          <text x="160" y="156" text-anchor="middle" font-size="11" font-weight="600" fill="rgba(15,23,42,0.75)" pointer-events="none">MAIN PANEL</text>
          <text x="160" y="174" text-anchor="middle" font-size="12" class="mono" fill="rgba(15,23,42,0.85)" pointer-events="none">${dev.power ? `${dev.main_brightness}% · ${esc(dev.main_color)}` : 'OFF'}</text>
        </svg>`;
    } else {
      visualizer = `<div class="strip-segs">${segs.map((c, i) =>
        `<button class="strip-seg ${this._selectedSegs.includes(i) ? 'sel' : ''}" data-seg="${i}" style="background:${dev.power ? esc(c) : '#334155'}"></button>`
      ).join('')}</div>`;
    }

    return `
      <div class="row between" style="margin-bottom:14px">
        <div class="row">
          ${this._devices.map((d) => `<button class="btn ${d.id === dev.id ? 'active' : ''}" data-pick-dev="${esc(d.id)}">${esc(d.name)} <span class="muted mono">${esc(d.sku)}</span></button>`).join('')}
        </div>
        <div class="row">
          <button class="btn ${this._syncBoth ? 'active' : ''}" id="sync-both">Sync Both H60A1s</button>
          <button class="btn primary" id="save-preset-btn">Save Preset</button>
        </div>
      </div>

      <div class="grid">
        <div class="card">
          <div class="row between">
            <div>
              <div style="font-size:16px;font-weight:600">${esc(dev.name)}</div>
              <div class="muted mono">${esc(dev.sku)} · ${esc(dev.ip)}:${dev.port} · ${esc(dev.protocol_mode)} · ${dev.lan_enabled ? 'LAN On' : 'LAN Off'}</div>
            </div>
            <button class="btn ${dev.power ? 'active' : ''}" id="toggle-power">${dev.power ? 'On' : 'Off'}</button>
          </div>
          <div class="stage">${visualizer}</div>
          <div class="row" style="margin-bottom:8px">
            <button class="btn" id="sel-ring">${isDual ? 'Ring' : 'All'}</button>
            ${isDual ? `<button class="btn" id="sel-main">Main Light</button><button class="btn" id="sel-all">All Zones</button>` : ''}
            <button class="btn" id="op-gradient">Gradient</button>
            <button class="btn" id="op-rotate">Rotate</button>
            <button class="btn" id="op-mirror">Mirror</button>
          </div>
          <div class="slider-row">
            <label><div class="row between muted"><span>Master</span><span class="mono">${dev.brightness}%</span></div>
              <input type="range" min="0" max="100" value="${dev.brightness}" id="sl-master"/></label>
            ${isDual ? `
            <label><div class="row between muted"><span>Outer Ring</span><span class="mono">${dev.ring_brightness}%</span></div>
              <input type="range" min="0" max="100" value="${dev.ring_brightness}" id="sl-ring"/></label>
            <label><div class="row between muted"><span>Main Panel</span><span class="mono">${dev.main_brightness}%</span></div>
              <input type="range" min="0" max="100" value="${dev.main_brightness}" id="sl-main"/></label>` : ''}
          </div>
        </div>

        <div class="card">
          <div style="font-size:15px;font-weight:600;margin-bottom:12px">Color & Warm White Calibration</div>
          <div class="row" style="margin-bottom:14px">
            <input type="color" id="color-input" value="${esc(this._pickerColor)}" style="width:54px;height:42px;border:none;background:transparent;cursor:pointer"/>
            <div style="flex:1">
              <div style="font-size:13px;font-weight:600">${this._mainSel && !this._selectedSegs.length ? 'Main Panel' : `${this._selectedSegs.length} segment(s)${this._mainSel ? ' + Main' : ''}`}</div>
              <div class="muted mono">${esc(this._pickerColor)}</div>
            </div>
          </div>
          <div class="muted" style="font-weight:600">Warm White RGB Swatches (2200K–5000K)</div>
          <div class="ww-grid">
            ${WARM_WHITES.map((w) => `<button class="ww" data-ww="${w.hex}" title="${w.name}"><span class="ww-chip" style="background:${w.hex}"></span><span class="mono">${w.k}</span></button>`).join('')}
          </div>
          <div class="muted" style="margin-top:16px;font-weight:600">Quick Presets</div>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
            ${this._presets.slice(0, 5).map((p) => `
              <button class="btn row between" data-apply-preset="${esc(p.id)}" style="width:100%;text-align:left">
                <span class="row">${thumbSvg(p.ring_colors, p.main_color, 30)}<span>${esc(p.name)}</span></span>
                <span class="muted mono">R:${p.ring_brightness}% M:${p.main_brightness}%</span>
              </button>`).join('')}
          </div>
        </div>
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
    const isPlaying = this._playback && this._playback.animation_id === anim.id;
    const kf = anim.keyframes[this._activeKfIdx] || anim.keyframes[0];
    return `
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
        <div class="row" style="gap:14px;margin-bottom:16px">
          <label style="flex:2"><span class="muted">Name</span><input type="text" id="anim-name" value="${esc(anim.name)}"/></label>
          <label style="flex:1"><span class="muted">Duration (sec)</span><input type="number" step="0.5" min="1" id="anim-dur" value="${(anim.duration_ms / 1000).toFixed(1)}"/></label>
          <label style="flex:1"><span class="muted">FPS</span><input type="number" min="1" max="20" id="anim-fps" value="${anim.fps}"/></label>
          <label style="flex:1"><span class="muted">Transition</span>
            <select id="anim-interp">
              <option value="linear" ${anim.interpolation === 'linear' ? 'selected' : ''}>Linear Fade</option>
              <option value="ease" ${anim.interpolation === 'ease' ? 'selected' : ''}>Ease In-Out</option>
              <option value="wave" ${anim.interpolation === 'wave' ? 'selected' : ''}>Wave Shift</option>
              <option value="step" ${anim.interpolation === 'step' ? 'selected' : ''}>Step</option>
            </select>
          </label>
        </div>
        <div class="muted" style="margin-bottom:8px">Keyframes</div>
        <div class="row" style="margin-bottom:14px">
          ${anim.keyframes.map((k, idx) => `
            <button class="btn ${idx === this._activeKfIdx ? 'active' : ''}" data-pick-kf="${idx}">
              <span class="row">${thumbSvg(k.ring_colors, k.main_color, 26)}<span class="mono">${(k.time_ms / 1000).toFixed(1)}s</span></span>
            </button>`).join('')}
          <button class="btn" id="add-kf">+ Add Keyframe</button>
        </div>
        ${kf ? `
          <div class="row" style="gap:12px">
            <label style="flex:1"><span class="muted">Ring Fill</span><input type="color" id="kf-ring-col" value="${esc(kf.ring_colors[0] || '#FFB86C')}" style="height:36px;width:100%"/></label>
            <label style="flex:1"><span class="muted">Main Panel</span><input type="color" id="kf-main-col" value="${esc(kf.main_color || '#FFB86C')}" style="height:36px;width:100%"/></label>
            <label style="flex:1"><span class="muted">Ring Bright (${kf.ring_brightness}%)</span><input type="range" id="kf-rb" min="0" max="100" value="${kf.ring_brightness}"/></label>
            <label style="flex:1"><span class="muted">Main Bright (${kf.main_brightness}%)</span><input type="range" id="kf-mb" min="0" max="100" value="${kf.main_brightness}"/></label>
          </div>` : ''}
      </div>`;
  }

  _renderDevices() {
    return `
      <div class="row between" style="margin-bottom:14px">
        <div class="muted mono">UDP Multicast 239.255.255.250:4001 · Listen 4002 · Send 4003</div>
        <div class="row">
          <button class="btn" id="scan-lan">Scan LAN</button>
          <button class="btn primary" id="toggle-add-dev">Add Device</button>
        </div>
      </div>
      ${this._showAddDevice ? `
        <div class="card" style="margin-bottom:14px">
          <div class="row" style="gap:10px">
            <label style="flex:1"><span class="muted">Name</span><input type="text" id="nd-name" placeholder="Living Room H60A1"/></label>
            <label style="flex:1"><span class="muted">SKU</span><input type="text" id="nd-sku" value="H60A1"/></label>
            <label style="flex:1"><span class="muted">IPv4</span><input type="text" id="nd-ip" placeholder="192.168.1.45"/></label>
            <label style="flex:1"><span class="muted">Layout</span>
              <select id="nd-layout">
                <option value="ceiling_ring_main">H60A1 Ring+Main</option>
                <option value="strip">RGBIC Strip</option>
                <option value="bar">Light Bar</option>
                <option value="bulb">Bulb</option>
              </select>
            </label>
            <button class="btn primary" id="save-new-dev" style="margin-top:16px">Save</button>
          </div>
        </div>` : ''}
      <div class="card" style="overflow-x:auto">
        <table>
          <thead><tr><th>Fixture</th><th>IP Address</th><th>Protocol</th><th>LAN Switch</th><th>Actions</th></tr></thead>
          <tbody>
            ${this._devices.map((d) => `
              <tr>
                <td><div class="row">${thumbSvg(d.segments, d.main_color, 30)}<div><div style="font-weight:600">${esc(d.name)}</div><div class="muted mono">${esc(d.sku)} · ${d.segment_count} segs</div></div></div></td>
                <td class="mono">${esc(d.ip)}:${d.port}</td>
                <td>
                  <select data-proto="${esc(d.id)}" style="width:auto">
                    <option value="ptReal" ${d.protocol_mode === 'ptReal' ? 'selected' : ''}>ptReal (Segments)</option>
                    <option value="razer" ${d.protocol_mode === 'razer' ? 'selected' : ''}>Razer Stream</option>
                    <option value="standard" ${d.protocol_mode === 'standard' ? 'selected' : ''}>Standard JSON</option>
                  </select>
                </td>
                <td><button class="btn ${d.lan_enabled ? 'active' : ''}" data-lan="${esc(d.id)}">${d.lan_enabled ? 'LAN On' : 'LAN Off'}</button></td>
                <td><button class="btn danger" data-del-dev="${esc(d.id)}">Remove</button></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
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
    sr.querySelectorAll('[data-pick-dev]').forEach((el) =>
      el.addEventListener('click', () => {
        this._activeId = el.dataset.pickDev;
        const d = this._activeDevice();
        this._selectedSegs = Array.from({ length: d?.segment_count || 13 }, (_, i) => i);
        this._mainSel = false;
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

    sr.querySelector('#color-input')?.addEventListener('input', (e) => applyColor(e.target.value));
    sr.querySelectorAll('[data-ww]').forEach((el) => el.addEventListener('click', () => applyColor(el.dataset.ww)));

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
    sr.querySelector('#sl-master')?.addEventListener('change', (e) =>
      this._pushState(this._targetIds(), { brightness: Number(e.target.value) })
    );
    sr.querySelector('#sl-ring')?.addEventListener('change', (e) =>
      this._pushState(this._targetIds(), { ring_brightness: Number(e.target.value) })
    );
    sr.querySelector('#sl-main')?.addEventListener('change', (e) =>
      this._pushState(this._targetIds(), { main_brightness: Number(e.target.value) })
    );

    sr.querySelector('#save-preset-btn')?.addEventListener('click', async () => {
      const d = this._activeDevice();
      if (!d) return;
      const name = prompt('Name for this preset:', `${d.name} Look`);
      if (!name) return;
      const created = await this._api('POST', 'presets', {
        name,
        category: 'static',
        layout_type: d.layout_type,
        ring_colors: d.segments,
        main_color: d.main_color,
        ring_brightness: d.ring_brightness,
        main_brightness: d.main_brightness,
      });
      this._presets.unshift(created);
      this._notify(`Saved preset "${name}"`);
    });

    sr.querySelectorAll('[data-apply-preset]').forEach((el) =>
      el.addEventListener('click', async () => {
        const res = await this._api('POST', `presets/${el.dataset.applyPreset}/apply`, { device_ids: this._targetIds() });
        this._devices = res.devices || this._devices;
        this._notify('Applied preset');
      })
    );
    sr.querySelectorAll('[data-del-preset]').forEach((el) =>
      el.addEventListener('click', async () => {
        await this._api('DELETE', `presets/${el.dataset.delPreset}`);
        this._presets = this._presets.filter((p) => p.id !== el.dataset.delPreset);
        this._render();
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
      a.interpolation = sr.querySelector('#anim-interp')?.value || 'ease';
      await this._api('POST', 'animations', a);
      this._notify(`Saved "${a.name}"`);
    });
    sr.querySelector('#play-anim')?.addEventListener('click', async () => {
      const a = getAnim();
      if (!a) return;
      const res = await this._api('POST', `animations/${a.id}/play`, { device_ids: this._targetIds() });
      this._playback = res.playback;
      this._notify(`Playing "${a.name}"`);
    });
    sr.querySelector('#stop-anim')?.addEventListener('click', async () => {
      await this._api('POST', 'animations/stop', {});
      this._playback = null;
      this._notify('Stopped animation');
    });

    // Devices events
    sr.querySelector('#scan-lan')?.addEventListener('click', async () => {
      this._notify('Scanning local LAN...');
      const res = await this._api('POST', 'scan', {});
      this._devices = res.devices || this._devices;
      this._notify(`Found ${(res.discovered || []).length} device(s), added ${res.added || 0}`);
    });
    sr.querySelector('#toggle-add-dev')?.addEventListener('click', () => {
      this._showAddDevice = !this._showAddDevice;
      this._render();
    });
    sr.querySelector('#save-new-dev')?.addEventListener('click', async () => {
      const payload = {
        name: sr.querySelector('#nd-name')?.value || 'Govee Light',
        sku: sr.querySelector('#nd-sku')?.value || 'H60A1',
        ip: sr.querySelector('#nd-ip')?.value || '',
        layout_type: sr.querySelector('#nd-layout')?.value || 'ceiling_ring_main',
        lan_enabled: true,
      };
      try {
        const dev = await this._api('POST', 'devices', payload);
        this._devices.push(dev);
        this._showAddDevice = false;
        this._notify(`Added ${dev.name}`);
      } catch (err) {
        this._notify(`Error: ${err?.message || err}`);
      }
    });
    sr.querySelectorAll('[data-lan]').forEach((el) =>
      el.addEventListener('click', async () => {
        const d = this._devices.find((x) => x.id === el.dataset.lan);
        if (!d) return;
        d.lan_enabled = !d.lan_enabled;
        await this._api('PUT', `devices/${d.id}`, { lan_enabled: d.lan_enabled });
        this._render();
      })
    );
    sr.querySelectorAll('[data-proto]').forEach((el) =>
      el.addEventListener('change', async () => {
        const d = this._devices.find((x) => x.id === el.dataset.proto);
        if (!d) return;
        d.protocol_mode = el.value;
        await this._api('PUT', `devices/${d.id}`, { protocol_mode: el.value });
        this._notify(`Protocol updated to ${el.value}`);
      })
    );
    sr.querySelectorAll('[data-del-dev]').forEach((el) =>
      el.addEventListener('click', async () => {
        await this._api('DELETE', `devices/${el.dataset.delDev}`);
        this._devices = this._devices.filter((d) => d.id !== el.dataset.delDev);
        this._render();
      })
    );
  }
}

customElements.define('govee-studio-panel', GoveeStudioPanel);
