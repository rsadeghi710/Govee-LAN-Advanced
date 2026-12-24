import type {
  ActivePlayback,
  GoveeDevice,
  LightAnimation,
  MqttConfig,
  Preset,
  StoreData,
  ThemeMode,
} from '../types/govee';

/**
 * Use relative paths (`./api/...`) so the app operates seamlessly inside
 * Home Assistant Ingress subpaths (`/api/hassio_ingress/<token>/`).
 */
async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`./api${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.error) message = err.error;
    } catch {
      // ignore json parse error
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export interface BootstrapResponse {
  store: StoreData;
  lanStatus: {
    listening: boolean;
    available: boolean;
    lastError: string | null;
    discoveredCount: number;
    ports: { discovery: number; listen: number; command: number };
  };
  mqttStatus: {
    connected: boolean;
    lastError: string | null;
    lastPublishedAt: string | null;
  };
  playback: ActivePlayback | null;
  storePath: string;
}

export const api = {
  bootstrap: () => request<BootstrapResponse>('/bootstrap'),

  // Devices
  addDevice: (payload: Partial<GoveeDevice>) =>
    request<GoveeDevice>('/devices', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDevice: (id: string, payload: Partial<GoveeDevice>) =>
    request<GoveeDevice>(`/devices/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteDevice: (id: string) =>
    request<{ deleted: boolean }>(`/devices/${id}`, { method: 'DELETE' }),
  updateDeviceState: (
    id: string,
    payload: Partial<
      Pick<GoveeDevice, 'power' | 'brightness' | 'ringBrightness' | 'mainBrightness' | 'segments' | 'mainColor'>
    >
  ) =>
    request<{ device: GoveeDevice; dispatch: { sent: boolean; packetsSent: number; protocol: string } }>(
      `/devices/${id}/state`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),
  scanLan: () =>
    request<{
      discovered: Array<{ ip: string; device: string; sku: string }>;
      udpAvailable: boolean;
      message: string;
      addedCount: number;
    }>('/devices/scan', { method: 'POST' }),

  // Presets
  createPreset: (payload: Omit<Preset, 'id' | 'createdAt'> & { id?: string }) =>
    request<Preset>('/presets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePreset: (id: string, payload: Partial<Preset>) =>
    request<Preset>(`/presets/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deletePreset: (id: string) =>
    request<{ deleted: boolean }>(`/presets/${id}`, { method: 'DELETE' }),
  applyPreset: (id: string, deviceIds: string[]) =>
    request<{ applied: boolean; mode: string; playback?: ActivePlayback }>(
      `/presets/${id}/apply`,
      {
        method: 'POST',
        body: JSON.stringify({ deviceIds }),
      }
    ),

  // Animations
  createAnimation: (payload: Omit<LightAnimation, 'id' | 'createdAt'> & { id?: string }) =>
    request<LightAnimation>('/animations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAnimation: (id: string, payload: Partial<LightAnimation>) =>
    request<LightAnimation>(`/animations/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteAnimation: (id: string) =>
    request<{ deleted: boolean }>(`/animations/${id}`, { method: 'DELETE' }),
  playAnimation: (id: string, deviceIds: string[]) =>
    request<{ playback: ActivePlayback }>(`/animations/${id}/play`, {
      method: 'POST',
      body: JSON.stringify({ deviceIds }),
    }),
  stopAnimation: () =>
    request<{ stopped: boolean }>('/animations/stop', { method: 'POST' }),

  // Settings & HA
  saveTheme: (theme: ThemeMode) =>
    request<{ theme: ThemeMode }>('/settings/theme', {
      method: 'PUT',
      body: JSON.stringify({ theme }),
    }),
  saveMqtt: (config: Partial<MqttConfig> & { haBaseUrl?: string }) =>
    request<{
      config: MqttConfig;
      status: { connected: boolean; lastError: string | null; lastPublishedAt: string | null };
      result: { connected: boolean; error: string | null };
    }>('/ha/mqtt', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),
  republishMqtt: () =>
    request<{
      publishedCount: number;
      status: { connected: boolean; lastError: string | null; lastPublishedAt: string | null };
    }>('/ha/mqtt/republish', { method: 'POST' }),
  getAddonFiles: () => request<{ files: Record<string, string> }>('/addon/files'),
  exportBackup: () =>
    request<{ exportedAt: string; version: string; presets: Preset[]; animations: LightAnimation[] }>('/export'),
  importBackup: (payload: { presets?: Preset[]; animations?: LightAnimation[] }) =>
    request<{ importedPresets: number; importedAnimations: number }>('/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
