import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Copy,
  FlipHorizontal2,
  Link2,
  Paintbrush,
  Play,
  Power,
  RotateCw,
  Shuffle,
  Sparkles,
  Square,
  ClipboardPaste,
} from 'lucide-react';
import type { ActivePlayback, GoveeDevice, Preset } from '../types/govee';
import { LAYOUT_LABELS, PROTOCOL_LABELS, interpolateColor } from '../types/govee';
import { FixtureThumbnail, FixtureVisualizer } from './FixtureVisualizer';
import { ColorInspector } from './ColorInspector';

interface StudioViewProps {
  devices: GoveeDevice[];
  activeDeviceId: string;
  onSelectDevice: (id: string) => void;
  syncBothH60A1: boolean;
  onToggleSyncBoth: () => void;
  presets: Preset[];
  playback: ActivePlayback | null;
  onUpdateState: (
    deviceIds: string[],
    patch: Partial<
      Pick<GoveeDevice, 'power' | 'brightness' | 'ringBrightness' | 'mainBrightness' | 'segments' | 'mainColor'>
    >
  ) => void;
  onApplyPreset: (presetId: string, deviceIds: string[]) => void;
  onSavePreset: (preset: Omit<Preset, 'id' | 'createdAt'>) => Promise<void>;
  onStopAnimation: () => void;
  onOpenTimeline: () => void;
  notify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

export const StudioView: React.FC<StudioViewProps> = ({
  devices,
  activeDeviceId,
  onSelectDevice,
  syncBothH60A1,
  onToggleSyncBoth,
  presets,
  playback,
  onUpdateState,
  onApplyPreset,
  onSavePreset,
  onStopAnimation,
  onOpenTimeline,
  notify,
}) => {
  const activeDevice = useMemo(
    () => devices.find((d) => d.id === activeDeviceId) || devices[0],
    [devices, activeDeviceId]
  );

  const [selectedSegments, setSelectedSegments] = useState<number[]>([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const [mainSelected, setMainSelected] = useState<boolean>(false);
  const [paintMode, setPaintMode] = useState<boolean>(false);
  const [brushColor, setBrushColor] = useState<string>('#FFB86C');
  const [clipboardColor, setClipboardColor] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [presetCategory, setPresetCategory] = useState<'static' | 'warm_white'>('static');

  const lastDeviceIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!activeDevice) return;
    if (lastDeviceIdRef.current !== activeDevice.id) {
      lastDeviceIdRef.current = activeDevice.id;
      if (activeDevice.layoutType === 'bulb') {
        setSelectedSegments([]);
        setMainSelected(true);
        setBrushColor(activeDevice.mainColor);
      } else {
        setSelectedSegments(Array.from({ length: activeDevice.segments.length }, (_, i) => i));
        setMainSelected(false);
        setBrushColor(activeDevice.segments[0] || activeDevice.mainColor);
      }
    }
  }, [activeDevice]);

  if (!activeDevice) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-12 text-center">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          No Govee devices registered yet. Add a device or scan your local LAN from the Devices view.
        </p>
      </div>
    );
  }

  const h60a1Devices = devices.filter((d) => d.layoutType === 'ceiling_ring_main');
  const targetIds =
    syncBothH60A1 && activeDevice.layoutType === 'ceiling_ring_main' && h60a1Devices.length > 1
      ? h60a1Devices.map((d) => d.id)
      : [activeDevice.id];

  const isDualZone = activeDevice.layoutType === 'ceiling_ring_main';

  const activePickerColor = mainSelected && selectedSegments.length === 0
    ? activeDevice.mainColor
    : selectedSegments.length > 0
    ? activeDevice.segments[selectedSegments[0]] || brushColor
    : brushColor;

  const zoneSummaryLabel = (() => {
    if (mainSelected && selectedSegments.length === 0) {
      return isDualZone ? 'Main Light Panel' : 'Bulb Color';
    }
    if (mainSelected && selectedSegments.length === activeDevice.segments.length) {
      return 'Ring + Main Light (All Zones)';
    }
    if (selectedSegments.length === activeDevice.segments.length && !mainSelected) {
      return isDualZone ? `Outer Ring (${selectedSegments.length} segments)` : 'All Segments';
    }
    if (selectedSegments.length === 1 && !mainSelected) {
      return `Segment ${selectedSegments[0] + 1}`;
    }
    if (selectedSegments.length > 1) {
      return `${selectedSegments.length} segments${mainSelected ? ' + Main' : ''}`;
    }
    return 'Brush Color';
  })();

  const handleSelectSegment = (idx: number, additive: boolean) => {
    setBrushColor(activeDevice.segments[idx] || brushColor);
    if (additive) {
      setSelectedSegments((prev) =>
        prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx].sort((a, b) => a - b)
      );
    } else {
      setSelectedSegments([idx]);
      setMainSelected(false);
    }
  };

  const handleSelectMain = (additive: boolean) => {
    setBrushColor(activeDevice.mainColor);
    if (additive) {
      setMainSelected((prev) => !prev);
    } else {
      setMainSelected(true);
      setSelectedSegments([]);
    }
  };

  const handlePaintSegment = (idx: number) => {
    const next = activeDevice.segments.slice();
    next[idx] = brushColor;
    onUpdateState(targetIds, { segments: next, power: true });
  };

  const handleColorChange = (hex: string) => {
    setBrushColor(hex);
    const patch: Partial<Pick<GoveeDevice, 'segments' | 'mainColor' | 'power'>> = { power: true };
    if (selectedSegments.length > 0) {
      const next = activeDevice.segments.slice();
      for (const idx of selectedSegments) {
        if (idx >= 0 && idx < next.length) next[idx] = hex;
      }
      patch.segments = next;
    }
    if (mainSelected || activeDevice.layoutType === 'bulb') {
      patch.mainColor = hex;
    }
    if (selectedSegments.length > 0 || mainSelected || activeDevice.layoutType === 'bulb') {
      onUpdateState(targetIds, patch);
    }
  };

  const applyGradient = () => {
    const idxs =
      selectedSegments.length >= 2
        ? [...selectedSegments].sort((a, b) => a - b)
        : Array.from({ length: activeDevice.segments.length }, (_, i) => i);
    if (idxs.length < 2) return;
    const startColor = activeDevice.segments[idxs[0]] || '#FF6B35';
    const endColor =
      activeDevice.segments[idxs[idxs.length - 1]] === startColor
        ? brushColor === startColor
          ? '#03A9F4'
          : brushColor
        : activeDevice.segments[idxs[idxs.length - 1]];
    const next = activeDevice.segments.slice();
    idxs.forEach((segIdx, pos) => {
      next[segIdx] = interpolateColor(startColor, endColor, pos / (idxs.length - 1));
    });
    onUpdateState(targetIds, { segments: next });
    notify('Applied gradient across selected segments', 'info');
  };

  const rotateRing = (dir: 1 | -1) => {
    const segs = activeDevice.segments;
    if (segs.length <= 1) return;
    const next =
      dir === 1
        ? [segs[segs.length - 1], ...segs.slice(0, segs.length - 1)]
        : [...segs.slice(1), segs[0]];
    onUpdateState(targetIds, { segments: next });
  };

  const mirrorRing = () => {
    const segs = activeDevice.segments.slice();
    const half = Math.floor(segs.length / 2);
    for (let i = 0; i < half; i++) {
      segs[segs.length - 1 - i] = segs[i];
    }
    onUpdateState(targetIds, { segments: segs });
    notify('Mirrored segment pattern', 'info');
  };

  const reverseRing = () => {
    onUpdateState(targetIds, { segments: [...activeDevice.segments].reverse() });
  };

  const handleSavePresetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = presetName.trim();
    if (!name) return;
    await onSavePreset({
      name,
      description: `Saved from ${activeDevice.name} (${isDualZone ? 'Ring + Main' : activeDevice.sku}).`,
      category: presetCategory,
      tags: isDualZone ? ['h60a1', 'dual-zone'] : [activeDevice.sku.toLowerCase()],
      layoutType: activeDevice.layoutType,
      ringColors: activeDevice.segments,
      mainColor: activeDevice.mainColor,
      ringBrightness: activeDevice.ringBrightness,
      mainBrightness: activeDevice.mainBrightness,
      isFavorite: false,
    });
    setPresetName('');
    setSaveOpen(false);
  };

  const staticPresets = presets.filter((p) => p.category !== 'animation').slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Device Picker Strip + Sync Both H60A1s */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-1">
          {devices.map((dev) => {
            const active = dev.id === activeDevice.id;
            const synced = syncBothH60A1 && h60a1Devices.some((h) => h.id === dev.id) && isDualZone;
            return (
              <button
                key={dev.id}
                type="button"
                onClick={() => onSelectDevice(dev.id)}
                className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#03A9F4] text-white'
                    : synced
                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span>{dev.name}</span>
                <span className={`font-mono text-[10px] ${active ? 'text-sky-100' : 'text-slate-400'}`}>
                  {dev.sku}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {h60a1Devices.length >= 2 && (
            <button
              type="button"
              onClick={onToggleSyncBoth}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                syncBothH60A1
                  ? 'border-[#03A9F4] bg-sky-500/15 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Sync Both H60A1s</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSaveOpen((v) => !v)}
            className="flex items-center gap-2 rounded-lg bg-[#03A9F4] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0288D1] transition-colors whitespace-nowrap shrink-0"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            <span>Save Preset</span>
          </button>
        </div>
      </div>

      {/* Inline Save Preset Drawer */}
      {saveOpen && (
        <form
          onSubmit={handleSavePresetSubmit}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/30 p-4"
        >
          <label className="flex-1 min-w-[200px] space-y-1">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Preset Name
            </span>
            <input
              type="text"
              required
              placeholder="e.g., Warm Reading + Teal Halo"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">Category</span>
            <select
              value={presetCategory}
              onChange={(e) => setPresetCategory(e.target.value as 'static' | 'warm_white')}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
            >
              <option value="static">Dual-Zone Scene</option>
              <option value="warm_white">Warm White</option>
            </select>
          </label>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="rounded-lg bg-[#03A9F4] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0288D1] whitespace-nowrap"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setSaveOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Main Split Workspace: Interactive Visualizer + Color & Zone Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Fixture Stage */}
        <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-6 space-y-5">
          {/* Device Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="font-[var(--font-display)] text-lg font-semibold text-slate-900 dark:text-slate-100">
                {activeDevice.name}
                {syncBothH60A1 && targetIds.length > 1 ? ` + ${targetIds.length - 1} synced` : ''}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                {LAYOUT_LABELS[activeDevice.layoutType]} · {activeDevice.ip}:{activeDevice.port} ·{' '}
                {PROTOCOL_LABELS[activeDevice.protocolMode]} ·{' '}
                {activeDevice.lanEnabled && !activeDevice.simulated ? 'Live LAN' : 'Simulator'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {playback && playback.targetDeviceIds.includes(activeDevice.id) && (
                <button
                  type="button"
                  onClick={onStopAnimation}
                  className="flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 whitespace-nowrap"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop {playback.animationName}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onUpdateState(targetIds, { power: !activeDevice.power })}
                className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeDevice.power
                    ? 'border-[#03A9F4] bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                <Power className="h-3.5 w-3.5" />
                <span>{activeDevice.power ? 'On' : 'Off'}</span>
              </button>
            </div>
          </div>

          {/* Interactive SVG Canvas */}
          <div className="flex flex-col items-center justify-center rounded-xl bg-slate-50 dark:bg-[#141923] border border-slate-100 dark:border-slate-800/80 py-6 px-4">
            <FixtureVisualizer
              device={activeDevice}
              selectedSegments={selectedSegments}
              mainSelected={mainSelected}
              onSelectSegment={handleSelectSegment}
              onSelectMain={handleSelectMain}
              paintMode={paintMode}
              activeColor={brushColor}
              onPaintSegment={handlePaintSegment}
              size={350}
            />
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400 text-center">
              {paintMode
                ? 'Drag across segments to paint with the active brush color.'
                : 'Click any segment or the main panel to edit. Hold Shift to multi-select.'}
            </p>
          </div>

          {/* Selection & Manipulation Toolbar */}
          {activeDevice.layoutType !== 'bulb' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSegments(Array.from({ length: activeDevice.segments.length }, (_, i) => i));
                      setMainSelected(false);
                    }}
                    className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {isDualZone ? 'Ring' : 'All Segments'}
                  </button>
                  {isDualZone && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSegments([]);
                        setMainSelected(true);
                      }}
                      className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Main Light
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSegments(Array.from({ length: activeDevice.segments.length }, (_, i) => i));
                      setMainSelected(isDualZone);
                    }}
                    className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    All Zones
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSegments(
                        Array.from({ length: activeDevice.segments.length }, (_, i) => i).filter((i) => i % 2 === 0)
                      );
                      setMainSelected(false);
                    }}
                    className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Odd
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSegments(
                        Array.from({ length: activeDevice.segments.length }, (_, i) => i).filter((i) => i % 2 === 1)
                      );
                      setMainSelected(false);
                    }}
                    className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Even
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setPaintMode((p) => !p)}
                  className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    paintMode
                      ? 'border-[#03A9F4] bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Paintbrush className="h-3.5 w-3.5" />
                  <span>{paintMode ? 'Brush Active' : 'Drag Paint'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={applyGradient}
                  className="flex items-center gap-1.5 rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Gradient</span>
                </button>
                <button
                  type="button"
                  onClick={() => rotateRing(1)}
                  className="flex items-center gap-1.5 rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span>Rotate</span>
                </button>
                <button
                  type="button"
                  onClick={mirrorRing}
                  className="flex items-center gap-1.5 rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  <FlipHorizontal2 className="h-3.5 w-3.5" />
                  <span>Mirror</span>
                </button>
                <button
                  type="button"
                  onClick={reverseRing}
                  className="flex items-center gap-1.5 rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  <span>Reverse</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setClipboardColor(activePickerColor);
                    notify(`Copied ${activePickerColor}`, 'info');
                  }}
                  className="flex items-center gap-1.5 rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </button>
                {clipboardColor && (
                  <button
                    type="button"
                    onClick={() => handleColorChange(clipboardColor)}
                    className="flex items-center gap-1.5 rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    <span>Paste</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Independent Dual-Zone Brightness Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
            <label className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Master</span>
                <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                  {activeDevice.brightness}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={activeDevice.brightness}
                onChange={(e) => onUpdateState(targetIds, { brightness: Number(e.target.value) })}
                className="ha-slider w-full"
              />
            </label>

            {isDualZone && (
              <>
                <label className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Outer Ring</span>
                    <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      {activeDevice.ringBrightness}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={activeDevice.ringBrightness}
                    onChange={(e) => onUpdateState(targetIds, { ringBrightness: Number(e.target.value) })}
                    className="ha-slider w-full"
                  />
                </label>

                <label className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Main Panel</span>
                    <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      {activeDevice.mainBrightness}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={activeDevice.mainBrightness}
                    onChange={(e) => onUpdateState(targetIds, { mainBrightness: Number(e.target.value) })}
                    className="ha-slider w-full"
                  />
                </label>
              </>
            )}
          </div>
        </section>

        {/* Right: Color Picker & Segment Inspector */}
        <aside className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-6 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <h3 className="font-[var(--font-display)] text-base font-semibold text-slate-900 dark:text-slate-100">
              Color Inspector
            </h3>
            <button
              type="button"
              onClick={onOpenTimeline}
              className="flex items-center gap-1.5 text-xs font-medium text-[#0284C7] dark:text-[#38BDF8] hover:underline whitespace-nowrap"
            >
              <Play className="h-3 w-3" />
              <span>Animate in Timeline</span>
            </button>
          </div>

          <ColorInspector
            color={activePickerColor}
            onChange={handleColorChange}
            zoneLabel={zoneSummaryLabel}
          />
        </aside>
      </div>

      {/* Quick Apply Presets Row */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-900 dark:text-slate-100">
            Quick Apply Presets
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Target: {targetIds.length > 1 ? `Both H60A1s (${targetIds.length})` : activeDevice.name}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          {staticPresets.map((preset) => {
            const isApplied = activeDevice.activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyPreset(preset.id, targetIds)}
                className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
                  isApplied
                    ? 'border-[#03A9F4] bg-sky-500/10'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <FixtureThumbnail
                  ringColors={preset.ringColors}
                  mainColor={preset.mainColor}
                  layoutType={preset.layoutType}
                  size={44}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {preset.name}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    R:{preset.ringBrightness}% · M:{preset.mainBrightness}%
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
