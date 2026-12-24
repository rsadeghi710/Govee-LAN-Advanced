import React, { useState } from 'react';
import {
  Plus,
  Power,
  Radar,
  Sliders,
  Trash2,
} from 'lucide-react';
import type {
  DeviceLayoutType,
  GoveeDevice,
  ProtocolMode,
} from '../types/govee';
import { LAYOUT_LABELS, PROTOCOL_LABELS } from '../types/govee';
import { FixtureThumbnail } from './FixtureVisualizer';

interface DevicesViewProps {
  devices: GoveeDevice[];
  lanStatus: {
    listening: boolean;
    available: boolean;
    lastError: string | null;
    ports: { discovery: number; listen: number; command: number };
  } | null;
  onScanLan: () => Promise<void>;
  onAddDevice: (payload: Partial<GoveeDevice>) => Promise<void>;
  onUpdateDevice: (id: string, payload: Partial<GoveeDevice>) => Promise<void>;
  onTogglePower: (device: GoveeDevice) => void;
  onDeleteDevice: (id: string) => Promise<void>;
  onOpenInStudio: (deviceId: string) => void;
}

export const DevicesView: React.FC<DevicesViewProps> = ({
  devices,
  lanStatus,
  onScanLan,
  onAddDevice,
  onUpdateDevice,
  onTogglePower,
  onDeleteDevice,
  onOpenInStudio,
}) => {
  const [scanning, setScanning] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    room: '',
    sku: 'H60A1',
    ip: '192.168.1.',
    port: 4003,
    layoutType: 'ceiling_ring_main' as DeviceLayoutType,
    segmentCount: 13,
    protocolMode: 'ptReal' as ProtocolMode,
    lanEnabled: true,
    simulated: true,
  });

  const handleScan = async () => {
    setScanning(true);
    try {
      await onScanLan();
    } finally {
      setScanning(false);
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onAddDevice(form);
    setAddOpen(false);
    setForm({
      name: '',
      room: '',
      sku: 'H60A1',
      ip: '192.168.1.',
      port: 4003,
      layoutType: 'ceiling_ring_main',
      segmentCount: 13,
      protocolMode: 'ptReal',
      lanEnabled: true,
      simulated: true,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
          UDP Multicast 239.255.255.250:{lanStatus?.ports.discovery || 4001} · Listen{' '}
          {lanStatus?.ports.listen || 4002} · Send {lanStatus?.ports.command || 4003} ·{' '}
          {lanStatus?.available ? 'Socket Ready' : 'Simulator Mode'}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleScan}
            disabled={scanning}
            className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1C2331] px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
          >
            <Radar className={`h-3.5 w-3.5 ${scanning ? 'animate-spin text-[#03A9F4]' : ''}`} />
            <span>{scanning ? 'Scanning LAN...' : 'Scan LAN'}</span>
          </button>
          <button
            type="button"
            onClick={() => setAddOpen((v) => !v)}
            className="flex items-center gap-2 rounded-lg bg-[#03A9F4] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0288D1] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Device</span>
          </button>
        </div>
      </div>

      {lanStatus?.lastError && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          UDP network notice: {lanStatus.lastError}. You can still edit layouts, build animations, and save presets in Simulator mode; live UDP packets dispatch automatically inside Home Assistant.
        </div>
      )}

      {/* Manual Add Device Form */}
      {addOpen && (
        <form
          onSubmit={handleAddSubmit}
          className="rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50/40 dark:bg-sky-950/20 p-5 space-y-4"
        >
          <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-900 dark:text-slate-100">
            Register Govee Fixture
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Name</span>
              <input
                type="text"
                required
                placeholder="Kitchen Ceiling"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Room</span>
              <input
                type="text"
                placeholder="Kitchen"
                value={form.room}
                onChange={(e) => setForm({ ...form, room: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Model SKU</span>
              <input
                type="text"
                required
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">IPv4 Address</span>
              <input
                type="text"
                required
                placeholder="192.168.1.45"
                value={form.ip}
                onChange={(e) => setForm({ ...form, ip: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#03A9F4] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Layout Profile</span>
              <select
                value={form.layoutType}
                onChange={(e) => {
                  const lt = e.target.value as DeviceLayoutType;
                  setForm({
                    ...form,
                    layoutType: lt,
                    segmentCount: lt === 'ceiling_ring_main' ? 13 : lt === 'bulb' ? 1 : lt === 'matrix' ? 16 : 10,
                    protocolMode: lt === 'bulb' ? 'standard' : 'ptReal',
                  });
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
              >
                {Object.entries(LAYOUT_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Segments</span>
              <input
                type="number"
                min={1}
                max={40}
                disabled={form.layoutType === 'bulb'}
                value={form.segmentCount}
                onChange={(e) => setForm({ ...form, segmentCount: Number(e.target.value) || 1 })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums disabled:opacity-50"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-slate-600 dark:text-slate-400">Protocol Mode</span>
              <select
                value={form.protocolMode}
                onChange={(e) => setForm({ ...form, protocolMode: e.target.value as ProtocolMode })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              >
                {Object.entries(PROTOCOL_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                className="flex-1 rounded-lg bg-[#03A9F4] py-2 text-xs font-semibold text-white hover:bg-[#0288D1]"
              >
                Save Fixture
              </button>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Device Table / List */}
      <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331]">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-semibold">Fixture</th>
                <th className="py-3 px-4 font-semibold">Address</th>
                <th className="py-3 px-4 font-semibold">Layout & Segments</th>
                <th className="py-3 px-4 font-semibold">Protocol</th>
                <th className="py-3 px-4 font-semibold">LAN Switch</th>
                <th className="py-3 px-4 font-semibold">Mode</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {devices.map((dev) => (
                <tr
                  key={dev.id}
                  className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-3">
                      <FixtureThumbnail
                        ringColors={dev.segments}
                        mainColor={dev.mainColor}
                        layoutType={dev.layoutType}
                        size={38}
                      />
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {dev.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          {dev.sku} · {dev.room}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                    {dev.ip}:{dev.port}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2">
                      <select
                        value={dev.layoutType}
                        onChange={(e) => {
                          const lt = e.target.value as DeviceLayoutType;
                          void onUpdateDevice(dev.id, {
                            layoutType: lt,
                            segmentCount:
                              lt === 'ceiling_ring_main' ? 13 : lt === 'bulb' ? 1 : lt === 'matrix' ? 16 : 10,
                          });
                        }}
                        className="rounded-md border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs text-slate-800 dark:text-slate-200 focus:border-[#03A9F4] focus:outline-none"
                      >
                        {Object.entries(LAYOUT_LABELS).map(([k, label]) => (
                          <option key={k} value={k} className="bg-white dark:bg-slate-900">
                            {label}
                          </option>
                        ))}
                      </select>
                      {dev.layoutType !== 'bulb' && (
                        <input
                          type="number"
                          min={1}
                          max={40}
                          value={dev.segmentCount}
                          onChange={(e) =>
                            void onUpdateDevice(dev.id, {
                              segmentCount: Math.max(1, Math.min(40, Number(e.target.value) || 1)),
                            })
                          }
                          aria-label={`Segment count for ${dev.name}`}
                          className="w-14 rounded-md border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 font-mono text-xs text-slate-800 dark:text-slate-200 tabular-nums"
                        />
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <select
                      value={dev.protocolMode}
                      onChange={(e) =>
                        void onUpdateDevice(dev.id, { protocolMode: e.target.value as ProtocolMode })
                      }
                      className="rounded-md border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs text-slate-800 dark:text-slate-200 focus:border-[#03A9F4] focus:outline-none"
                    >
                      {Object.entries(PROTOCOL_LABELS).map(([k, label]) => (
                        <option key={k} value={k} className="bg-white dark:bg-slate-900">
                          {label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => void onUpdateDevice(dev.id, { lanEnabled: !dev.lanEnabled })}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        dev.lanEnabled
                          ? 'border-[#03A9F4] bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : 'border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {dev.lanEnabled ? 'LAN On' : 'LAN Off'}
                    </button>
                  </td>
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => void onUpdateDevice(dev.id, { simulated: !dev.simulated })}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        dev.simulated
                          ? 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          : 'border-emerald-400 dark:border-emerald-700 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {dev.simulated ? 'Simulator' : 'Live UDP'}
                    </button>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onTogglePower(dev)}
                        title="Toggle power"
                        className={`rounded-md p-1.5 transition-colors ${
                          dev.power
                            ? 'text-[#0284C7] dark:text-[#38BDF8] bg-sky-500/10'
                            : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Power className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenInStudio(dev.id)}
                        title="Edit in Studio"
                        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                      >
                        <Sliders className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteDevice(dev.id)}
                        title="Delete device"
                        className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Concise LAN Enable Guide */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-5 space-y-2">
        <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-900 dark:text-slate-100">
          Enabling Local LAN Control per Govee Device
        </h3>
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          In the Govee Home mobile app, open each fixture (including both H60A1 ceiling lights), tap Settings, and turn on <strong>LAN Control</strong>. Keep the protocol mode set to <strong>Segmented ptReal (UDP)</strong> for individual H60A1 ring and main-light control, or <strong>Razer Stream (UDP)</strong> for fast low-latency strip animations. Switch a fixture from Simulator to Live UDP once your add-on is running inside Home Assistant.
        </p>
      </div>
    </div>
  );
};
