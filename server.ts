import express, { type Request, type Response } from 'express';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';
import {
  resizeColorArray,
  sampleAnimationFrame,
  type ActivePlayback,
  type GoveeDevice,
  type LightAnimation,
  type Preset,
  type StoreData,
} from './src/types/govee';
import { loadStore, saveStore, STORE_FILE } from './server/store';
import { GoveeLanEngine, isValidIPv4 } from './server/goveeLan';
import { MqttDiscoveryBridge, buildColorHexFromMqtt } from './server/mqttBridge';

dotenv.config();

const PORT = Number(process.env.INGRESS_PORT || process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

let store: StoreData = loadStore();
const sseClients = new Set<Response>();
let activePlayback: ActivePlayback | null = null;
let playbackTimer: NodeJS.Timeout | null = null;

function broadcast(event: string, data: unknown): void {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function safeSave(): void {
  saveStore(store);
}

function applyPresetToDevices(preset: Preset, deviceIds: string[]): GoveeDevice[] {
  const updated: GoveeDevice[] = [];
  for (const dev of store.devices) {
    if (!deviceIds.includes(dev.id)) continue;
    dev.power = true;
    dev.segments = resizeColorArray(preset.ringColors, dev.segmentCount, preset.mainColor);
    dev.mainColor = preset.mainColor;
    dev.ringBrightness = preset.ringBrightness;
    dev.mainBrightness = preset.mainBrightness;
    dev.brightness = Math.max(preset.ringBrightness, preset.mainBrightness);
    dev.activePresetId = preset.id;
    dev.activeAnimationId = preset.animationId || null;
    updated.push(dev);
    void lanEngine.applyColorFrame(dev);
    mqttBridge.publishDeviceState(dev);
  }
  safeSave();
  broadcast('devices', store.devices);
  return updated;
}

function stopPlayback(): void {
  if (playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
  if (activePlayback) {
    for (const dev of store.devices) {
      if (activePlayback.targetDeviceIds.includes(dev.id)) {
        dev.activeAnimationId = null;
        mqttBridge.publishDeviceState(dev);
      }
    }
  }
  activePlayback = null;
  safeSave();
  broadcast('playback', null);
  broadcast('devices', store.devices);
}

function startPlayback(animation: LightAnimation, targetDeviceIds: string[]): ActivePlayback {
  if (playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }

  const validTargets = targetDeviceIds.filter((id) => store.devices.some((d) => d.id === id));
  const ids = validTargets.length > 0 ? validTargets : store.devices.slice(0, 2).map((d) => d.id);

  activePlayback = {
    animationId: animation.id,
    animationName: animation.name,
    targetDeviceIds: ids,
    startedAt: Date.now(),
    durationMs: Math.max(500, animation.durationMs),
    fps: Math.max(1, Math.min(20, animation.fps || 8)),
    loop: animation.loop,
    interpolation: animation.interpolation,
    progressMs: 0,
    playing: true,
  };

  for (const dev of store.devices) {
    if (ids.includes(dev.id)) {
      dev.power = true;
      dev.activeAnimationId = animation.id;
      mqttBridge.publishDeviceState(dev);
    }
  }

  const intervalMs = Math.max(50, Math.round(1000 / activePlayback.fps));
  playbackTimer = setInterval(() => {
    if (!activePlayback) return;
    const elapsed = Date.now() - activePlayback.startedAt;
    if (!activePlayback.loop && elapsed >= activePlayback.durationMs) {
      stopPlayback();
      return;
    }
    const progressMs = activePlayback.loop
      ? elapsed % activePlayback.durationMs
      : Math.min(elapsed, activePlayback.durationMs);
    activePlayback.progressMs = progressMs;

    const currentAnim = store.animations.find((a) => a.id === activePlayback?.animationId) || animation;
    const frameUpdates: Array<{
      id: string;
      segments: string[];
      mainColor: string;
      ringBrightness: number;
      mainBrightness: number;
    }> = [];

    for (const dev of store.devices) {
      if (!activePlayback.targetDeviceIds.includes(dev.id)) continue;
      const frame = sampleAnimationFrame(currentAnim, progressMs, dev.segmentCount);
      dev.segments = frame.ringColors;
      dev.mainColor = frame.mainColor;
      dev.ringBrightness = frame.ringBrightness;
      dev.mainBrightness = frame.mainBrightness;
      dev.brightness = Math.max(frame.ringBrightness, frame.mainBrightness);
      frameUpdates.push({
        id: dev.id,
        segments: dev.segments,
        mainColor: dev.mainColor,
        ringBrightness: dev.ringBrightness,
        mainBrightness: dev.mainBrightness,
      });
      void lanEngine.applyColorFrame(dev);
    }

    broadcast('frame', {
      animationId: activePlayback.animationId,
      progressMs,
      durationMs: activePlayback.durationMs,
      updates: frameUpdates,
    });
  }, intervalMs);

  broadcast('playback', activePlayback);
  broadcast('devices', store.devices);
  return activePlayback;
}

const lanEngine = new GoveeLanEngine(store.settings.lan, (info) => {
  const existing = store.devices.find((d) => d.ip === info.ip);
  if (existing) {
    existing.online = true;
    existing.lastSeen = new Date().toISOString();
    existing.sku = info.sku || existing.sku;
    safeSave();
    broadcast('devices', store.devices);
  }
});

const mqttBridge = new MqttDiscoveryBridge(store.settings.mqtt, {
  getDevices: () => store.devices,
  getPresets: () => store.presets,
  getAnimations: () => store.animations,
  onLightCommand: (deviceId, payload) => {
    const dev = store.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    if (payload.state) dev.power = payload.state === 'ON';
    if (typeof payload.brightness === 'number') {
      dev.brightness = Math.max(0, Math.min(100, Math.round(payload.brightness)));
      dev.ringBrightness = dev.brightness;
      dev.mainBrightness = dev.brightness;
    }
    if (payload.color) {
      const hex = buildColorHexFromMqtt(payload.color);
      if (hex) {
        dev.mainColor = hex;
        dev.segments = Array.from({ length: dev.segmentCount }, () => hex);
      }
    }
    if (payload.effect) {
      const effectName = payload.effect;
      if (effectName.startsWith('Anim: ')) {
        const anim = store.animations.find((a) => `Anim: ${a.name}` === effectName);
        if (anim) startPlayback(anim, [dev.id]);
        return;
      }
      const preset = store.presets.find((p) => p.name === effectName);
      if (preset) {
        stopPlayback();
        applyPresetToDevices(preset, [dev.id]);
        return;
      }
    }
    safeSave();
    void lanEngine.applyColorFrame(dev);
    mqttBridge.publishDeviceState(dev);
    broadcast('devices', store.devices);
  },
  onPresetSelect: (deviceId, name) => {
    if (name.startsWith('Anim: ')) {
      const anim = store.animations.find((a) => `Anim: ${a.name}` === name);
      if (anim) startPlayback(anim, [deviceId]);
      return;
    }
    const preset = store.presets.find((p) => p.name === name);
    if (preset) {
      stopPlayback();
      applyPresetToDevices(preset, [deviceId]);
    }
  },
  onStopAnimation: () => stopPlayback(),
  onStatusChange: (connected, lastError) => {
    store.settings.mqtt.connected = connected;
    store.settings.mqtt.lastError = lastError;
    broadcast('mqttStatus', {
      connected,
      lastError,
      lastPublishedAt: store.settings.mqtt.lastPublishedAt || null,
    });
  },
});

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Health & Bootstrap
  app.get('/api/bootstrap', (_req, res) => {
    res.json({
      store,
      lanStatus: lanEngine.getStatus(),
      mqttStatus: mqttBridge.getStatus(),
      playback: activePlayback,
      storePath: STORE_FILE,
    });
  });

  // Live SSE playback & state stream
  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(`event: playback\ndata: ${JSON.stringify(activePlayback)}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // Devices
  app.get('/api/devices', (_req, res) => {
    res.json({ devices: store.devices, lanStatus: lanEngine.getStatus() });
  });

  app.post('/api/devices', (req, res) => {
    const body = req.body || {};
    const ip = String(body.ip || '').trim();
    if (!isValidIPv4(ip)) {
      return res.status(400).json({ error: 'Please provide a valid IPv4 address.' });
    }
    const layoutType = body.layoutType || 'ceiling_ring_main';
    const segmentCount =
      layoutType === 'bulb'
        ? 1
        : Math.max(1, Math.min(40, Number(body.segmentCount || (layoutType === 'ceiling_ring_main' ? 13 : 10))));
    const mainColor = typeof body.mainColor === 'string' ? body.mainColor : '#FFB86C';

    const newDevice: GoveeDevice = {
      id: body.id || `govee-${crypto.randomBytes(4).toString('hex')}`,
      name: String(body.name || 'New Govee Light').trim(),
      sku: String(body.sku || (layoutType === 'ceiling_ring_main' ? 'H60A1' : 'H61A1')).trim().toUpperCase(),
      room: String(body.room || 'Unassigned').trim(),
      ip,
      port: Number(body.port || 4003),
      layoutType,
      ringSegmentCount: segmentCount,
      segmentCount,
      lanEnabled: Boolean(body.lanEnabled ?? false),
      simulated: Boolean(body.simulated ?? true),
      protocolMode: body.protocolMode || (layoutType === 'bulb' ? 'standard' : 'ptReal'),
      power: true,
      brightness: 80,
      ringBrightness: 80,
      mainBrightness: 80,
      segments: Array.from({ length: segmentCount }, () => mainColor),
      mainColor,
      activePresetId: null,
      activeAnimationId: null,
      online: true,
      lastSeen: new Date().toISOString(),
    };
    store.devices.push(newDevice);
    safeSave();
    mqttBridge.publishDiscovery();
    broadcast('devices', store.devices);
    res.status(201).json(newDevice);
  });

  app.put('/api/devices/:id', (req, res) => {
    const dev = store.devices.find((d) => d.id === req.params.id);
    if (!dev) return res.status(404).json({ error: 'Device not found' });
    const body = req.body || {};

    if (body.ip !== undefined) {
      const ip = String(body.ip).trim();
      if (!isValidIPv4(ip)) {
        return res.status(400).json({ error: 'Invalid IPv4 address.' });
      }
      dev.ip = ip;
    }
    if (body.name !== undefined) dev.name = String(body.name).trim();
    if (body.room !== undefined) dev.room = String(body.room).trim();
    if (body.sku !== undefined) dev.sku = String(body.sku).trim().toUpperCase();
    if (body.port !== undefined) dev.port = Math.max(1, Math.min(65535, Number(body.port)));
    if (body.layoutType !== undefined) dev.layoutType = body.layoutType;
    if (body.protocolMode !== undefined) dev.protocolMode = body.protocolMode;
    if (typeof body.lanEnabled === 'boolean') dev.lanEnabled = body.lanEnabled;
    if (typeof body.simulated === 'boolean') dev.simulated = body.simulated;
    if (typeof body.segmentCount === 'number') {
      const nextCount = dev.layoutType === 'bulb' ? 1 : Math.max(1, Math.min(40, Math.round(body.segmentCount)));
      dev.segmentCount = nextCount;
      dev.ringSegmentCount = nextCount;
      dev.segments = resizeColorArray(dev.segments, nextCount, dev.mainColor);
    }
    safeSave();
    mqttBridge.publishDiscovery();
    broadcast('devices', store.devices);
    res.json(dev);
  });

  app.delete('/api/devices/:id', (req, res) => {
    const idx = store.devices.findIndex((d) => d.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Device not found' });
    store.devices.splice(idx, 1);
    safeSave();
    mqttBridge.publishDiscovery();
    broadcast('devices', store.devices);
    res.json({ deleted: true });
  });

  app.put('/api/devices/:id/state', async (req, res) => {
    const dev = store.devices.find((d) => d.id === req.params.id);
    if (!dev) return res.status(404).json({ error: 'Device not found' });
    const body = req.body || {};

    if (typeof body.power === 'boolean') dev.power = body.power;
    if (typeof body.brightness === 'number') dev.brightness = Math.max(0, Math.min(100, Math.round(body.brightness)));
    if (typeof body.ringBrightness === 'number')
      dev.ringBrightness = Math.max(0, Math.min(100, Math.round(body.ringBrightness)));
    if (typeof body.mainBrightness === 'number')
      dev.mainBrightness = Math.max(0, Math.min(100, Math.round(body.mainBrightness)));
    if (Array.isArray(body.segments)) {
      dev.segments = resizeColorArray(body.segments, dev.segmentCount, dev.mainColor);
      dev.activePresetId = null;
    }
    if (typeof body.mainColor === 'string') {
      dev.mainColor = body.mainColor;
      dev.activePresetId = null;
    }

    safeSave();
    const dispatch = await lanEngine.applyColorFrame(dev);
    mqttBridge.publishDeviceState(dev);
    broadcast('devices', store.devices);
    res.json({ device: dev, dispatch });
  });

  app.post('/api/devices/scan', async (_req, res) => {
    const result = await lanEngine.scan(1400);
    // Add newly discovered devices automatically if IP is not yet registered
    let addedCount = 0;
    for (const d of result.discovered) {
      if (!store.devices.some((existing) => existing.ip === d.ip)) {
        const isH60A1 = d.sku.toUpperCase().includes('H60A1');
        store.devices.push({
          id: `lan-${crypto.randomBytes(3).toString('hex')}`,
          name: `${d.sku} (${d.ip.split('.').pop()})`,
          sku: d.sku,
          room: 'Discovered',
          ip: d.ip,
          port: 4003,
          layoutType: isH60A1 ? 'ceiling_ring_main' : 'strip',
          ringSegmentCount: isH60A1 ? 13 : 10,
          segmentCount: isH60A1 ? 13 : 10,
          lanEnabled: true,
          simulated: false,
          protocolMode: isH60A1 ? 'ptReal' : 'standard',
          power: true,
          brightness: 80,
          ringBrightness: 80,
          mainBrightness: 80,
          segments: Array.from({ length: isH60A1 ? 13 : 10 }, () => '#FFB86C'),
          mainColor: '#FFB86C',
          activePresetId: null,
          activeAnimationId: null,
          online: true,
          lastSeen: new Date().toISOString(),
        });
        addedCount++;
      }
    }
    if (addedCount > 0) {
      safeSave();
      mqttBridge.publishDiscovery();
      broadcast('devices', store.devices);
    }
    res.json({ ...result, addedCount, lanStatus: lanEngine.getStatus() });
  });

  // Presets
  app.get('/api/presets', (_req, res) => {
    res.json(store.presets);
  });

  app.post('/api/presets', (req, res) => {
    const body = req.body || {};
    const preset: Preset = {
      id: body.id || `preset-${crypto.randomBytes(4).toString('hex')}`,
      name: String(body.name || 'Untitled Preset').trim(),
      description: String(body.description || '').trim(),
      category: body.category || 'static',
      tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
      layoutType: body.layoutType || 'ceiling_ring_main',
      ringColors: Array.isArray(body.ringColors) ? body.ringColors : ['#FFB86C'],
      mainColor: typeof body.mainColor === 'string' ? body.mainColor : '#FFB86C',
      ringBrightness: Number(body.ringBrightness ?? 80),
      mainBrightness: Number(body.mainBrightness ?? 80),
      animationId: body.animationId,
      isFavorite: Boolean(body.isFavorite ?? false),
      createdAt: new Date().toISOString(),
    };
    store.presets.unshift(preset);
    safeSave();
    mqttBridge.publishDiscovery();
    broadcast('presets', store.presets);
    res.status(201).json(preset);
  });

  app.put('/api/presets/:id', (req, res) => {
    const preset = store.presets.find((p) => p.id === req.params.id);
    if (!preset) return res.status(404).json({ error: 'Preset not found' });
    const body = req.body || {};
    if (body.name !== undefined) preset.name = String(body.name).trim();
    if (body.description !== undefined) preset.description = String(body.description).trim();
    if (body.category !== undefined) preset.category = body.category;
    if (Array.isArray(body.tags)) preset.tags = body.tags.map(String);
    if (Array.isArray(body.ringColors)) preset.ringColors = body.ringColors;
    if (typeof body.mainColor === 'string') preset.mainColor = body.mainColor;
    if (typeof body.ringBrightness === 'number') preset.ringBrightness = body.ringBrightness;
    if (typeof body.mainBrightness === 'number') preset.mainBrightness = body.mainBrightness;
    if (typeof body.isFavorite === 'boolean') preset.isFavorite = body.isFavorite;
    safeSave();
    mqttBridge.publishDiscovery();
    broadcast('presets', store.presets);
    res.json(preset);
  });

  app.delete('/api/presets/:id', (req, res) => {
    const idx = store.presets.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Preset not found' });
    store.presets.splice(idx, 1);
    safeSave();
    mqttBridge.publishDiscovery();
    broadcast('presets', store.presets);
    res.json({ deleted: true });
  });

  app.post('/api/presets/:id/apply', (req, res) => {
    const preset = store.presets.find((p) => p.id === req.params.id);
    if (!preset) return res.status(404).json({ error: 'Preset not found' });
    const targetIds: string[] =
      Array.isArray(req.body?.deviceIds) && req.body.deviceIds.length > 0
        ? req.body.deviceIds
        : store.devices.filter((d) => d.layoutType === 'ceiling_ring_main').map((d) => d.id);

    if (preset.category === 'animation' && preset.animationId) {
      const anim = store.animations.find((a) => a.id === preset.animationId);
      if (anim) {
        const pb = startPlayback(anim, targetIds);
        return res.json({ applied: true, mode: 'animation', playback: pb });
      }
    }

    stopPlayback();
    const updated = applyPresetToDevices(preset, targetIds);
    res.json({ applied: true, mode: 'static', updatedCount: updated.length });
  });

  // Animations
  app.get('/api/animations', (_req, res) => {
    res.json({ animations: store.animations, playback: activePlayback });
  });

  app.post('/api/animations', (req, res) => {
    const body = req.body || {};
    const anim: LightAnimation = {
      id: body.id || `anim-${crypto.randomBytes(4).toString('hex')}`,
      name: String(body.name || 'Custom Animation').trim(),
      description: String(body.description || '').trim(),
      durationMs: Math.max(500, Number(body.durationMs || 6000)),
      fps: Math.max(1, Math.min(20, Number(body.fps || 8))),
      loop: Boolean(body.loop ?? true),
      interpolation: body.interpolation || 'ease',
      targetLayout: body.targetLayout || 'ceiling_ring_main',
      keyframes: Array.isArray(body.keyframes) ? body.keyframes : [],
      isFavorite: Boolean(body.isFavorite ?? false),
      createdAt: new Date().toISOString(),
    };
    store.animations.unshift(anim);
    safeSave();
    mqttBridge.publishDiscovery();
    broadcast('animations', store.animations);
    res.status(201).json(anim);
  });

  app.put('/api/animations/:id', (req, res) => {
    const anim = store.animations.find((a) => a.id === req.params.id);
    if (!anim) return res.status(404).json({ error: 'Animation not found' });
    const body = req.body || {};
    if (body.name !== undefined) anim.name = String(body.name).trim();
    if (body.description !== undefined) anim.description = String(body.description).trim();
    if (typeof body.durationMs === 'number') anim.durationMs = Math.max(500, body.durationMs);
    if (typeof body.fps === 'number') anim.fps = Math.max(1, Math.min(20, body.fps));
    if (typeof body.loop === 'boolean') anim.loop = body.loop;
    if (body.interpolation !== undefined) anim.interpolation = body.interpolation;
    if (Array.isArray(body.keyframes)) anim.keyframes = body.keyframes;
    if (typeof body.isFavorite === 'boolean') anim.isFavorite = body.isFavorite;
    safeSave();
    mqttBridge.publishDiscovery();
    broadcast('animations', store.animations);
    res.json(anim);
  });

  app.delete('/api/animations/:id', (req, res) => {
    if (activePlayback?.animationId === req.params.id) {
      stopPlayback();
    }
    const idx = store.animations.findIndex((a) => a.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Animation not found' });
    store.animations.splice(idx, 1);
    safeSave();
    mqttBridge.publishDiscovery();
    broadcast('animations', store.animations);
    res.json({ deleted: true });
  });

  app.post('/api/animations/:id/play', (req, res) => {
    const anim = store.animations.find((a) => a.id === req.params.id);
    if (!anim) return res.status(404).json({ error: 'Animation not found' });
    const targetIds: string[] =
      Array.isArray(req.body?.deviceIds) && req.body.deviceIds.length > 0
        ? req.body.deviceIds
        : store.devices.filter((d) => d.layoutType === 'ceiling_ring_main').map((d) => d.id);
    const pb = startPlayback(anim, targetIds);
    res.json({ playback: pb });
  });

  app.post('/api/animations/stop', (_req, res) => {
    stopPlayback();
    res.json({ stopped: true });
  });

  // Settings & MQTT
  app.put('/api/settings/theme', (req, res) => {
    const theme = req.body?.theme === 'light' ? 'light' : 'dark';
    store.settings.theme = theme;
    safeSave();
    res.json({ theme });
  });

  app.get('/api/ha/mqtt', (_req, res) => {
    res.json({
      config: { ...store.settings.mqtt, password: store.settings.mqtt.password ? '••••••••' : '' },
      status: mqttBridge.getStatus(),
      haBaseUrl: store.settings.haBaseUrl,
    });
  });

  app.put('/api/ha/mqtt', async (req, res) => {
    const body = req.body || {};
    const nextPassword =
      body.password === '••••••••' || body.password === undefined
        ? store.settings.mqtt.password
        : String(body.password);

    store.settings.mqtt = {
      ...store.settings.mqtt,
      enabled: Boolean(body.enabled),
      host: String(body.host || 'core-mosquitto').trim(),
      port: Number(body.port || 1883),
      username: String(body.username || ''),
      password: nextPassword,
      discoveryPrefix: String(body.discoveryPrefix || 'homeassistant').trim(),
      clientId: String(body.clientId || 'govee-studio-ha-addon').trim(),
    };
    if (body.haBaseUrl) {
      store.settings.haBaseUrl = String(body.haBaseUrl).trim();
    }
    safeSave();
    const result = await mqttBridge.connect(store.settings.mqtt);
    res.json({
      config: { ...store.settings.mqtt, password: store.settings.mqtt.password ? '••••••••' : '' },
      status: mqttBridge.getStatus(),
      result,
    });
  });

  app.post('/api/ha/mqtt/republish', (_req, res) => {
    const result = mqttBridge.publishDiscovery();
    safeSave();
    res.json({ ...result, status: mqttBridge.getStatus() });
  });

  // Expose real HACS custom integration package files for inspection & download
  app.get('/api/addon/files', (_req, res) => {
    const rootDir = process.cwd();
    const mapping: Record<string, string> = {
      'hacs.json': path.join(rootDir, 'hacs.json'),
      'manifest.json': path.join(rootDir, 'custom_components/govee_studio/manifest.json'),
      'services.yaml': path.join(rootDir, 'custom_components/govee_studio/services.yaml'),
      'govee_lan.py': path.join(rootDir, 'custom_components/govee_studio/govee_lan.py'),
      'README.md': path.join(rootDir, 'README.md'),
    };
    const files: Record<string, string> = {};
    for (const [label, filePath] of Object.entries(mapping)) {
      if (fs.existsSync(filePath)) {
        files[label] = fs.readFileSync(filePath, 'utf-8');
      }
    }
    res.json({ files });
  });

  // Import/Export backup
  app.get('/api/export', (_req, res) => {
    res.json({
      exportedAt: new Date().toISOString(),
      version: '1.0.0',
      presets: store.presets,
      animations: store.animations,
    });
  });

  app.post('/api/import', (req, res) => {
    const body = req.body || {};
    let importedPresets = 0;
    let importedAnimations = 0;
    if (Array.isArray(body.presets)) {
      for (const p of body.presets) {
        if (p?.name && Array.isArray(p?.ringColors)) {
          store.presets.unshift({
            ...p,
            id: `preset-${crypto.randomBytes(4).toString('hex')}`,
            createdAt: new Date().toISOString(),
          });
          importedPresets++;
        }
      }
    }
    if (Array.isArray(body.animations)) {
      for (const a of body.animations) {
        if (a?.name && Array.isArray(a?.keyframes)) {
          store.animations.unshift({
            ...a,
            id: `anim-${crypto.randomBytes(4).toString('hex')}`,
            createdAt: new Date().toISOString(),
          });
          importedAnimations++;
        }
      }
    }
    safeSave();
    mqttBridge.publishDiscovery();
    broadcast('presets', store.presets);
    broadcast('animations', store.animations);
    res.json({ importedPresets, importedAnimations });
  });

  // Vite dev middleware vs static production serve
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[govee-studio] Server running on http://0.0.0.0:${PORT}`);
    // Initialize UDP listener asynchronously without blocking boot
    void lanEngine.start();
    if (store.settings.mqtt.enabled) {
      void mqttBridge.connect(store.settings.mqtt);
    }
  });
}

void createApp();
