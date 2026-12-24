import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Film,
  Home,
  Lightbulb,
  Menu,
  Moon,
  Package,
  Radio,
  Square,
  Sun,
  X,
} from 'lucide-react';
import type {
  ActivePlayback,
  AppSettings,
  GoveeDevice,
  LightAnimation,
  MqttConfig,
  Preset,
  ThemeMode,
} from './types/govee';
import { api, type BootstrapResponse } from './lib/api';
import { StudioView } from './components/StudioView';
import { TimelineView } from './components/TimelineView';
import { PresetsView } from './components/PresetsView';
import { DevicesView } from './components/DevicesView';
import { HomeAssistantView } from './components/HomeAssistantView';
import { AddonView } from './components/AddonView';

type ViewKey = 'studio' | 'timeline' | 'presets' | 'devices' | 'ha' | 'addon';

interface Toast {
  id: number;
  message: string;
  type: 'success' | 'info' | 'error';
}

const NAV_ITEMS: Array<{ key: ViewKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'studio', label: 'Studio', icon: Lightbulb },
  { key: 'timeline', label: 'Timeline', icon: Film },
  { key: 'presets', label: 'Presets', icon: Bookmark },
  { key: 'devices', label: 'Devices', icon: Radio },
  { key: 'ha', label: 'HA & MQTT', icon: Home },
  { key: 'addon', label: 'HACS', icon: Package },
];

const VIEW_TITLES: Record<ViewKey, string> = {
  studio: 'Lighting Studio',
  timeline: 'Animation Timeline',
  presets: 'Preset Library',
  devices: 'Govee LAN Devices',
  ha: 'Home Assistant & MQTT',
  addon: 'HACS Integration',
};

export default function App() {
  const [view, setView] = useState<ViewKey>('studio');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [devices, setDevices] = useState<GoveeDevice[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [animations, setAnimations] = useState<LightAnimation[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [lanStatus, setLanStatus] = useState<BootstrapResponse['lanStatus'] | null>(null);
  const [mqttStatus, setMqttStatus] = useState<BootstrapResponse['mqttStatus']>({
    connected: false,
    lastError: null,
    lastPublishedAt: null,
  });
  const [playback, setPlayback] = useState<ActivePlayback | null>(null);

  const [activeDeviceId, setActiveDeviceId] = useState<string>('');
  const [syncBothH60A1, setSyncBothH60A1] = useState<boolean>(false);
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const pendingTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const notify = useCallback((message: string, type: Toast['type'] = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  // Apply Tailwind dark class whenever theme changes
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Initial bootstrap from Express backend
  useEffect(() => {
    let mounted = true;
    api
      .bootstrap()
      .then((res) => {
        if (!mounted) return;
        setDevices(res.store.devices);
        setPresets(res.store.presets);
        setAnimations(res.store.animations);
        setSettings(res.store.settings);
        setLanStatus(res.lanStatus);
        setMqttStatus(res.mqttStatus);
        setPlayback(res.playback);
        setTheme(res.store.settings.theme || 'dark');
        setActiveDeviceId(res.store.devices[0]?.id || '');
      })
      .catch((err) => {
        if (!mounted) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to reach Govee Studio server.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Subscribe to Server-Sent Events for live playback frames & MQTT/HA changes
  useEffect(() => {
    const es = new EventSource('./api/stream');
    es.addEventListener('devices', (e) => {
      try {
        setDevices(JSON.parse((e as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('presets', (e) => {
      try {
        setPresets(JSON.parse((e as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('animations', (e) => {
      try {
        setAnimations(JSON.parse((e as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('playback', (e) => {
      try {
        setPlayback(JSON.parse((e as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('mqttStatus', (e) => {
      try {
        setMqttStatus(JSON.parse((e as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    es.addEventListener('frame', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          animationId: string;
          progressMs: number;
          durationMs: number;
          updates: Array<{
            id: string;
            segments: string[];
            mainColor: string;
            ringBrightness: number;
            mainBrightness: number;
          }>;
        };
        setPlayback((prev) =>
          prev ? { ...prev, progressMs: data.progressMs, durationMs: data.durationMs } : prev
        );
        setDevices((prev) =>
          prev.map((d) => {
            const u = data.updates.find((x) => x.id === d.id);
            if (!u) return d;
            return {
              ...d,
              segments: u.segments,
              mainColor: u.mainColor,
              ringBrightness: u.ringBrightness,
              mainBrightness: u.mainBrightness,
            };
          })
        );
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, []);

  const toggleTheme = async () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      await api.saveTheme(next);
    } catch {
      // ignore if offline
    }
  };

  // Optimistic update + debounced LAN dispatch so sliders & color wheel stay silky smooth
  const handleUpdateState = useCallback(
    (
      deviceIds: string[],
      patch: Partial<
        Pick<
          GoveeDevice,
          'power' | 'brightness' | 'ringBrightness' | 'mainBrightness' | 'segments' | 'mainColor'
        >
      >
    ) => {
      setDevices((prev) =>
        prev.map((d) => (deviceIds.includes(d.id) ? { ...d, ...patch, activePresetId: null } : d))
      );

      for (const id of deviceIds) {
        const existing = pendingTimers.current.get(id);
        if (existing) clearTimeout(existing);
        const timer = setTimeout(() => {
          pendingTimers.current.delete(id);
          api.updateDeviceState(id, patch).catch(() => {
            notify('Failed to sync device state', 'error');
          });
        }, 45);
        pendingTimers.current.set(id, timer);
      }
    },
    [notify]
  );

  const handleApplyPreset = async (presetId: string, deviceIds: string[]) => {
    try {
      const res = await api.applyPreset(presetId, deviceIds);
      const preset = presets.find((p) => p.id === presetId);
      notify(
        res.mode === 'animation'
          ? `Started "${preset?.name || 'animation'}"`
          : `Applied "${preset?.name || 'preset'}" to ${deviceIds.length} fixture(s)`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to apply preset', 'error');
    }
  };

  const handleSavePreset = async (payload: Omit<Preset, 'id' | 'createdAt'>) => {
    try {
      const created = await api.createPreset(payload);
      setPresets((prev) => (prev.some((p) => p.id === created.id) ? prev : [created, ...prev]));
      notify(`Saved preset "${created.name}"`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save preset', 'error');
    }
  };

  const handleToggleFavorite = async (preset: Preset) => {
    try {
      const updated = await api.updatePreset(preset.id, { isFavorite: !preset.isFavorite });
      setPresets((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch {
      notify('Could not update favorite', 'error');
    }
  };

  const handleDuplicatePreset = async (preset: Preset) => {
    await handleSavePreset({
      ...preset,
      name: `${preset.name} (Copy)`,
      isFavorite: false,
    });
  };

  const handleDeletePreset = async (id: string) => {
    try {
      await api.deletePreset(id);
      setPresets((prev) => prev.filter((p) => p.id !== id));
      notify('Deleted preset', 'info');
    } catch {
      notify('Could not delete preset', 'error');
    }
  };

  const handleSaveAnimation = async (anim: LightAnimation, isNew: boolean) => {
    try {
      if (isNew) {
        const created = await api.createAnimation(anim);
        setAnimations((prev) => (prev.some((a) => a.id === created.id) ? prev : [created, ...prev]));
        notify(`Saved animation "${created.name}"`);
      } else {
        const updated = await api.updateAnimation(anim.id, anim);
        setAnimations((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
        notify(`Updated "${updated.name}"`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save animation', 'error');
    }
  };

  const handleDeleteAnimation = async (id: string) => {
    try {
      await api.deleteAnimation(id);
      setAnimations((prev) => prev.filter((a) => a.id !== id));
      notify('Deleted animation', 'info');
    } catch {
      notify('Failed to delete animation', 'error');
    }
  };

  const handlePlayAnimation = async (animId: string, deviceIds: string[]) => {
    try {
      const res = await api.playAnimation(animId, deviceIds);
      setPlayback(res.playback);
      notify(`Playing "${res.playback.animationName}" on ${deviceIds.length} fixture(s)`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to start animation', 'error');
    }
  };

  const handleStopAnimation = async () => {
    try {
      await api.stopAnimation();
      setPlayback(null);
      notify('Stopped active animation', 'info');
    } catch {
      notify('Failed to stop animation', 'error');
    }
  };

  const handleScanLan = async () => {
    try {
      const res = await api.scanLan();
      notify(res.message, res.udpAvailable ? 'success' : 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'LAN scan failed', 'error');
    }
  };

  const handleAddDevice = async (payload: Partial<GoveeDevice>) => {
    try {
      const dev = await api.addDevice(payload);
      setDevices((prev) => (prev.some((d) => d.id === dev.id) ? prev : [...prev, dev]));
      notify(`Added "${dev.name}"`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to add device', 'error');
    }
  };

  const handleUpdateDevice = async (id: string, payload: Partial<GoveeDevice>) => {
    try {
      const updated = await api.updateDevice(id, payload);
      setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update device', 'error');
    }
  };

  const handleDeleteDevice = async (id: string) => {
    try {
      await api.deleteDevice(id);
      setDevices((prev) => {
        const next = prev.filter((d) => d.id !== id);
        if (activeDeviceId === id) setActiveDeviceId(next[0]?.id || '');
        return next;
      });
      notify('Removed device', 'info');
    } catch {
      notify('Failed to remove device', 'error');
    }
  };

  const handleSaveMqtt = async (config: Partial<MqttConfig> & { haBaseUrl?: string }) => {
    try {
      const res = await api.saveMqtt(config);
      setMqttStatus(res.status);
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              mqtt: res.config,
              haBaseUrl: config.haBaseUrl || prev.haBaseUrl,
            }
          : prev
      );
      if (res.result.connected) {
        notify('Connected to MQTT broker and published HA entities');
      } else if (config.enabled) {
        notify(res.result.error || 'Saved MQTT settings (broker unreachable)', 'info');
      } else {
        notify('Saved MQTT settings (disabled)', 'info');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save MQTT config', 'error');
    }
  };

  const handleRepublishMqtt = async () => {
    try {
      const res = await api.republishMqtt();
      setMqttStatus(res.status);
      notify(
        res.publishedCount > 0
          ? `Published ${res.publishedCount} Home Assistant discovery payloads`
          : 'Connect to an MQTT broker first to publish discovery entities',
        res.publishedCount > 0 ? 'success' : 'info'
      );
    } catch {
      notify('Failed to republish discovery payloads', 'error');
    }
  };

  const handleExportBackup = async () => {
    try {
      const data = await api.exportBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `govee-studio-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify('Exported presets & animations backup');
    } catch {
      notify('Export failed', 'error');
    }
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.importBackup(parsed);
      notify(`Imported ${res.importedPresets} preset(s) and ${res.importedAnimations} animation(s)`);
    } catch {
      notify('Invalid backup JSON file', 'error');
    }
  };

  const navContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="flex items-center gap-2.5 px-2 pt-1">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#03A9F4] text-white shrink-0">
            <Lightbulb className="h-4 w-4" />
          </div>
          <span className="font-[var(--font-display)] text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            Govee Studio
          </span>
        </div>

        <nav className="space-y-1" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = view === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setView(item.key);
                  setMobileNavOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-sky-500/15 text-[#0284C7] dark:text-[#38BDF8]'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-slate-200 dark:border-slate-800 pt-4 px-2 space-y-1 text-xs text-slate-500 dark:text-slate-400">
        <div className="font-medium text-slate-700 dark:text-slate-300">HACS Custom Integration</div>
        <div className="font-mono text-[11px] tabular-nums">
          {devices.length} devices · {presets.length} presets
        </div>
        <div className="font-mono text-[11px]">
          MQTT {mqttStatus.connected ? 'connected' : 'standby'}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F5F7F9] dark:bg-[#111827] text-slate-900 dark:text-slate-100 transition-colors">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161C27]">
        {navContent}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[80vw] border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161C27]">
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation"
              className="absolute right-3 top-4 rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
            {navContent}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Single-Row Top Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#161C27]/95 backdrop-blur-sm px-4 sm:px-6 h-14">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden rounded-md p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="font-[var(--font-display)] text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate whitespace-nowrap">
              {VIEW_TITLES[view]}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {playback && (
              <button
                type="button"
                onClick={() => void handleStopAnimation()}
                className="flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 whitespace-nowrap"
              >
                <Square className="h-3 w-3 fill-current" />
                <span className="hidden sm:inline">Stop</span>
                <span className="max-w-[140px] truncate">{playback.animationName}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void toggleTheme()}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1C2331] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </header>

        {/* Active View Viewport */}
        <main className="flex-1 px-4 sm:px-6 py-6 max-w-[1440px] w-full mx-auto">
          {loading ? (
            <div className="space-y-4">
              <div className="h-12 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-7 h-96 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
                <div className="xl:col-span-5 h-96 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
              </div>
            </div>
          ) : loadError ? (
            <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-6 text-sm text-rose-800 dark:text-rose-200">
              {loadError}
            </div>
          ) : (
            <>
              {view === 'studio' && (
                <StudioView
                  devices={devices}
                  activeDeviceId={activeDeviceId}
                  onSelectDevice={setActiveDeviceId}
                  syncBothH60A1={syncBothH60A1}
                  onToggleSyncBoth={() => setSyncBothH60A1((v) => !v)}
                  presets={presets}
                  playback={playback}
                  onUpdateState={handleUpdateState}
                  onApplyPreset={handleApplyPreset}
                  onSavePreset={handleSavePreset}
                  onStopAnimation={() => void handleStopAnimation()}
                  onOpenTimeline={() => setView('timeline')}
                  notify={notify}
                />
              )}

              {view === 'timeline' && (
                <TimelineView
                  devices={devices}
                  animations={animations}
                  playback={playback}
                  onSaveAnimation={handleSaveAnimation}
                  onDeleteAnimation={handleDeleteAnimation}
                  onPlayAnimation={handlePlayAnimation}
                  onStopAnimation={handleStopAnimation}
                  notify={notify}
                />
              )}

              {view === 'presets' && (
                <PresetsView
                  devices={devices}
                  presets={presets}
                  onApplyPreset={handleApplyPreset}
                  onToggleFavorite={handleToggleFavorite}
                  onDuplicatePreset={handleDuplicatePreset}
                  onDeletePreset={handleDeletePreset}
                  onExportBackup={handleExportBackup}
                  onImportBackup={handleImportBackup}
                />
              )}

              {view === 'devices' && (
                <DevicesView
                  devices={devices}
                  lanStatus={lanStatus}
                  onScanLan={handleScanLan}
                  onAddDevice={handleAddDevice}
                  onUpdateDevice={handleUpdateDevice}
                  onTogglePower={(d) => handleUpdateState([d.id], { power: !d.power })}
                  onDeleteDevice={handleDeleteDevice}
                  onOpenInStudio={(id) => {
                    setActiveDeviceId(id);
                    setView('studio');
                  }}
                />
              )}

              {view === 'ha' && settings && (
                <HomeAssistantView
                  devices={devices}
                  presets={presets}
                  animations={animations}
                  mqttConfig={settings.mqtt}
                  haBaseUrl={settings.haBaseUrl}
                  mqttStatus={mqttStatus}
                  onSaveMqtt={handleSaveMqtt}
                  onRepublishMqtt={handleRepublishMqtt}
                  notify={notify}
                />
              )}

              {view === 'addon' && <AddonView notify={notify} />}
            </>
          )}
        </main>
      </div>

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-lg border px-4 py-2.5 text-xs font-medium shadow-lg ${
                t.type === 'error'
                  ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 text-rose-900 dark:text-rose-100'
                  : t.type === 'info'
                  ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1C2331] text-slate-800 dark:text-slate-100'
                  : 'border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950 text-sky-900 dark:text-sky-100'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
