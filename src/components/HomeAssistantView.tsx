import React, { useState } from 'react';
import { Check, Copy, RefreshCw, Save } from 'lucide-react';
import type { GoveeDevice, LightAnimation, MqttConfig, Preset } from '../types/govee';

interface HomeAssistantViewProps {
  devices: GoveeDevice[];
  presets: Preset[];
  animations: LightAnimation[];
  mqttConfig: MqttConfig;
  haBaseUrl: string;
  mqttStatus: {
    connected: boolean;
    lastError: string | null;
    lastPublishedAt: string | null;
  };
  onSaveMqtt: (config: Partial<MqttConfig> & { haBaseUrl?: string }) => Promise<void>;
  onRepublishMqtt: () => Promise<void>;
  notify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

export const HomeAssistantView: React.FC<HomeAssistantViewProps> = ({
  devices,
  presets,
  animations,
  mqttConfig,
  haBaseUrl,
  mqttStatus,
  onSaveMqtt,
  onRepublishMqtt,
  notify,
}) => {
  const [form, setForm] = useState({
    enabled: mqttConfig.enabled,
    host: mqttConfig.host,
    port: mqttConfig.port,
    username: mqttConfig.username,
    password: mqttConfig.password,
    discoveryPrefix: mqttConfig.discoveryPrefix,
    clientId: mqttConfig.clientId,
    haBaseUrl,
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const samplePreset = presets[0];
  const sampleAnim = animations[0];
  const h60a1Ids = devices.filter((d) => d.layoutType === 'ceiling_ring_main').map((d) => d.id);

  const yamlRestCommands = `# configuration.yaml — Govee Studio REST commands
rest_command:
  govee_studio_apply_preset:
    url: "http://127.0.0.1:8099/api/presets/{{ preset_id }}/apply"
    method: POST
    content_type: "application/json"
    payload: '{"deviceIds": {{ device_ids | tojson }}}'

  govee_studio_play_animation:
    url: "http://127.0.0.1:8099/api/animations/{{ animation_id }}/play"
    method: POST
    content_type: "application/json"
    payload: '{"deviceIds": {{ device_ids | tojson }}}'

  govee_studio_stop_animations:
    url: "http://127.0.0.1:8099/api/animations/stop"
    method: POST`;

  const yamlAutomation = `# automations.yaml — Sunset animation on both H60A1 ceiling lights
alias: "Govee H60A1 Sunset Ring at Dusk"
trigger:
  - platform: sun
    event: sunset
    offset: "-00:15:00"
action:
  - service: rest_command.govee_studio_play_animation
    data:
      animation_id: "${sampleAnim?.id || 'anim-sunset-chase'}"
      device_ids: ${JSON.stringify(h60a1Ids)}
mode: single`;

  const curlExample = `curl -X POST http://homeassistant.local:8099/api/presets/${
    samplePreset?.id || 'preset-cozy-sunset'
  }/apply \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({ deviceIds: h60a1Ids })}'`;

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      notify('Copied snippet to clipboard', 'info');
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      notify('Clipboard copy blocked by browser', 'error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveMqtt(form);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* MQTT Discovery Configuration */}
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="font-[var(--font-display)] text-base font-semibold text-slate-900 dark:text-slate-100">
                MQTT Auto-Discovery
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Broker status: {mqttStatus.connected ? 'Connected to broker' : 'Disconnected'}
                {mqttStatus.lastPublishedAt ? ` · Last published` : ''}
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 accent-[#03A9F4]"
              />
              <span>Enable MQTT</span>
            </label>
          </div>

          {mqttStatus.lastError && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              {mqttStatus.lastError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Broker Host</span>
              <input
                type="text"
                value={form.host}
                onChange={(e) => setForm({ ...form, host: e.target.value })}
                placeholder="core-mosquitto"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Port</span>
              <input
                type="number"
                value={form.port}
                onChange={(e) => setForm({ ...form, port: Number(e.target.value) || 1883 })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#03A9F4] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Username</span>
              <input
                type="text"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Password</span>
              <input
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Discovery Prefix</span>
              <input
                type="text"
                value={form.discoveryPrefix}
                onChange={(e) => setForm({ ...form, discoveryPrefix: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">HA Base URL</span>
              <input
                type="text"
                value={form.haBaseUrl}
                onChange={(e) => setForm({ ...form, haBaseUrl: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-1.5 rounded-lg bg-[#03A9F4] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0288D1] disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save & Connect'}</span>
            </button>
            <button
              type="button"
              onClick={() => void onRepublishMqtt()}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Republish Entities</span>
            </button>
          </div>
        </form>

        {/* Auto-Discovered Home Assistant Entities Table */}
        <section className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-6 space-y-4">
          <div className="pb-3 border-b border-slate-100 dark:border-slate-800">
            <h2 className="font-[var(--font-display)] text-base font-semibold text-slate-900 dark:text-slate-100">
              Published Home Assistant Entities
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {devices.length * 2 + 1} entities synced under prefix{' '}
              <span className="font-mono">{form.discoveryPrefix}</span>
            </p>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {devices.map((d) => (
              <React.Fragment key={d.id}>
                <div className="flex items-center justify-between py-2.5 gap-2">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">{d.name}</div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      light.govee_studio_{d.id.replace(/-/g, '_')}
                    </div>
                  </div>
                  <span className="text-slate-500 dark:text-slate-400">RGB + Effects</span>
                </div>
                <div className="flex items-center justify-between py-2.5 gap-2">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {d.name} Preset
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      select.govee_studio_{d.id.replace(/-/g, '_')}_preset
                    </div>
                  </div>
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    {presets.length + animations.length} options
                  </span>
                </div>
              </React.Fragment>
            ))}
            <div className="flex items-center justify-between py-2.5 gap-2">
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Stop All Animations
                </div>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  button.govee_studio_stop_all_animations
                </div>
              </div>
              <span className="text-slate-500 dark:text-slate-400">Action Button</span>
            </div>
          </div>
        </section>
      </div>

      {/* REST API & YAML Automation Examples */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {[
          { id: 'rest', title: 'REST Command Configuration (YAML)', code: yamlRestCommands },
          { id: 'auto', title: 'Example Dusk Automation (YAML)', code: yamlAutomation },
        ].map((block) => (
          <section
            key={block.id}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-900 dark:text-slate-100">
                {block.title}
              </h3>
              <button
                type="button"
                onClick={() => void copyText(block.id, block.code)}
                className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {copiedId === block.id ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-200">
              {block.code}
            </pre>
          </section>
        ))}
      </div>

      {/* Direct Webhook Test */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-slate-800">
          <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-900 dark:text-slate-100">
            REST Webhook Example (cURL)
          </h3>
          <button
            type="button"
            onClick={() => void copyText('curl', curlExample)}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {copiedId === 'curl' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedId === 'curl' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <pre className="overflow-x-auto bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-200">
          {curlExample}
        </pre>
      </section>
    </div>
  );
};
