import mqtt, { type MqttClient } from 'mqtt';
import type { GoveeDevice, LightAnimation, MqttConfig, Preset } from '../src/types/govee';
import { hexToRgb, rgbToHex } from '../src/types/govee';

interface BridgeCallbacks {
  getDevices: () => GoveeDevice[];
  getPresets: () => Preset[];
  getAnimations: () => LightAnimation[];
  onLightCommand: (
    deviceId: string,
    payload: {
      state?: 'ON' | 'OFF';
      brightness?: number;
      color?: { r: number; g: number; b: number };
      effect?: string;
    }
  ) => void;
  onPresetSelect: (deviceId: string, presetName: string) => void;
  onStopAnimation: () => void;
  onStatusChange: (connected: boolean, lastError: string | null) => void;
}

export class MqttDiscoveryBridge {
  private client: MqttClient | null = null;
  private config: MqttConfig;
  private callbacks: BridgeCallbacks;
  private prefix = 'homeassistant';

  constructor(config: MqttConfig, callbacks: BridgeCallbacks) {
    this.config = { ...config };
    this.prefix = config.discoveryPrefix || 'homeassistant';
    this.callbacks = callbacks;
  }

  public getStatus(): { connected: boolean; lastError: string | null; lastPublishedAt: string | null } {
    return {
      connected: this.config.connected,
      lastError: this.config.lastError || null,
      lastPublishedAt: this.config.lastPublishedAt || null,
    };
  }

  public async connect(nextConfig: MqttConfig): Promise<{ connected: boolean; error: string | null }> {
    await this.disconnect();
    this.config = { ...nextConfig };
    this.prefix = (nextConfig.discoveryPrefix || 'homeassistant').replace(/\/+$/, '');

    if (!nextConfig.enabled || !nextConfig.host.trim()) {
      this.config.connected = false;
      this.config.lastError = null;
      this.callbacks.onStatusChange(false, null);
      return { connected: false, error: null };
    }

    const url = `mqtt://${nextConfig.host.trim()}:${Number(nextConfig.port) || 1883}`;

    return new Promise((resolve) => {
      let settled = false;
      const done = (connected: boolean, error: string | null) => {
        if (settled) return;
        settled = true;
        this.config.connected = connected;
        this.config.lastError = error;
        this.callbacks.onStatusChange(connected, error);
        resolve({ connected, error });
      };

      const timeout = setTimeout(() => {
        done(false, `Connection timed out reaching ${url}`);
      }, 4500);

      try {
        const client = mqtt.connect(url, {
          clientId: nextConfig.clientId || 'govee-studio-ha-addon',
          username: nextConfig.username || undefined,
          password: nextConfig.password || undefined,
          connectTimeout: 4000,
          reconnectPeriod: 15000,
        });

        this.client = client;

        client.on('connect', () => {
          clearTimeout(timeout);
          this.config.connected = true;
          this.config.lastError = null;
          this.callbacks.onStatusChange(true, null);

          // Subscribe to all Govee Studio command topics
          client.subscribe([
            'govee_studio/light/+/set',
            'govee_studio/preset/+/set',
            'govee_studio/action/stop',
          ]);

          this.publishDiscovery();
          done(true, null);
        });

        client.on('error', (err) => {
          clearTimeout(timeout);
          done(false, err.message);
        });

        client.on('offline', () => {
          this.config.connected = false;
          this.callbacks.onStatusChange(false, 'Broker offline');
        });

        client.on('message', (topic, messageBuffer) => {
          const text = messageBuffer.toString('utf-8');
          if (topic === 'govee_studio/action/stop') {
            this.callbacks.onStopAnimation();
            return;
          }
          const lightMatch = topic.match(/^govee_studio\/light\/([^/]+)\/set$/);
          if (lightMatch) {
            try {
              const payload = JSON.parse(text);
              this.callbacks.onLightCommand(lightMatch[1], payload);
            } catch {
              // ignore malformed payload
            }
            return;
          }
          const presetMatch = topic.match(/^govee_studio\/preset\/([^/]+)\/set$/);
          if (presetMatch) {
            this.callbacks.onPresetSelect(presetMatch[1], text.trim());
          }
        });
      } catch (err) {
        clearTimeout(timeout);
        done(false, err instanceof Error ? err.message : 'MQTT connection failed');
      }
    });
  }

  public async disconnect(): Promise<void> {
    if (!this.client) return;
    const old = this.client;
    this.client = null;
    await new Promise<void>((resolve) => {
      try {
        old.end(true, {}, () => resolve());
      } catch {
        resolve();
      }
    });
    this.config.connected = false;
  }

  public publishDiscovery(): { publishedCount: number } {
    if (!this.client || !this.config.connected) {
      return { publishedCount: 0 };
    }
    const devices = this.callbacks.getDevices();
    const presets = this.callbacks.getPresets();
    const animations = this.callbacks.getAnimations();
    const effectList = [
      ...presets.map((p) => p.name),
      ...animations.map((a) => `Anim: ${a.name}`),
    ];
    let count = 0;

    for (const dev of devices) {
      const deviceInfo = {
        identifiers: [`govee_studio_${dev.id}`],
        name: dev.name,
        manufacturer: 'Govee',
        model: `${dev.sku} (LAN Studio)`,
      };

      // Light entity (JSON schema with color + brightness + effects)
      const lightConfig = {
        name: dev.name,
        unique_id: `govee_studio_light_${dev.id}`,
        schema: 'json',
        state_topic: `govee_studio/light/${dev.id}/state`,
        command_topic: `govee_studio/light/${dev.id}/set`,
        brightness: true,
        brightness_scale: 100,
        supported_color_modes: ['rgb'],
        effect: true,
        effect_list: effectList,
        device: deviceInfo,
      };
      this.client.publish(
        `${this.prefix}/light/govee_studio_${dev.id}/config`,
        JSON.stringify(lightConfig),
        { retain: true }
      );
      count++;

      // Preset Selector entity
      const selectConfig = {
        name: `${dev.name} Preset`,
        unique_id: `govee_studio_preset_${dev.id}`,
        state_topic: `govee_studio/preset/${dev.id}/state`,
        command_topic: `govee_studio/preset/${dev.id}/set`,
        options: effectList.length > 0 ? effectList : ['None'],
        device: deviceInfo,
      };
      this.client.publish(
        `${this.prefix}/select/govee_studio_${dev.id}_preset/config`,
        JSON.stringify(selectConfig),
        { retain: true }
      );
      count++;

      this.publishDeviceState(dev);
    }

    // Global Stop Animation button
    const stopBtn = {
      name: 'Stop All Animations',
      unique_id: 'govee_studio_stop_animations',
      command_topic: 'govee_studio/action/stop',
      icon: 'mdi:stop-circle-outline',
      device: {
        identifiers: ['govee_studio_controller'],
        name: 'Govee Studio Controller',
        manufacturer: 'Govee Studio Add-on',
        model: 'LAN Studio Bridge',
      },
    };
    this.client.publish(
      `${this.prefix}/button/govee_studio_stop/config`,
      JSON.stringify(stopBtn),
      { retain: true }
    );
    count++;

    this.config.lastPublishedAt = new Date().toISOString();
    return { publishedCount: count };
  }

  public publishDeviceState(dev: GoveeDevice): void {
    if (!this.client || !this.config.connected) return;
    const rgb = hexToRgb(dev.mainColor || dev.segments[0] || '#FFB86C');
    const presets = this.callbacks.getPresets();
    const animations = this.callbacks.getAnimations();
    const activeAnim = animations.find((a) => a.id === dev.activeAnimationId);
    const activePreset = presets.find((p) => p.id === dev.activePresetId);
    const effect = activeAnim
      ? `Anim: ${activeAnim.name}`
      : activePreset
      ? activePreset.name
      : undefined;

    this.client.publish(
      `govee_studio/light/${dev.id}/state`,
      JSON.stringify({
        state: dev.power ? 'ON' : 'OFF',
        brightness: Math.round(dev.brightness),
        color_mode: 'rgb',
        color: { r: rgb.r, g: rgb.g, b: rgb.b },
        effect: effect || null,
      }),
      { retain: true }
    );

    if (effect) {
      this.client.publish(`govee_studio/preset/${dev.id}/state`, effect, { retain: true });
    }
  }
}

export function buildColorHexFromMqtt(color?: { r: number; g: number; b: number }): string | null {
  if (!color) return null;
  return rgbToHex(color.r, color.g, color.b);
}
