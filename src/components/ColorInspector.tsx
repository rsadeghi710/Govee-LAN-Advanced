import React, { useEffect, useRef, useState } from 'react';
import {
  WARM_WHITE_SWATCHES,
  hexToHsv,
  hexToRgb,
  hsvToHex,
  normalizeHex,
  rgbToHex,
} from '../types/govee';

interface ColorInspectorProps {
  color: string;
  onChange: (hex: string) => void;
  zoneLabel?: string;
}

const ACCENT_SWATCHES = [
  '#FF4D4D',
  '#FF6B35',
  '#FF9248',
  '#FACC15',
  '#22C55E',
  '#14B8A6',
  '#03A9F4',
  '#3B82F6',
  '#6366F1',
  '#8B5CF6',
  '#EC4899',
  '#FFFFFF',
];

export const ColorInspector: React.FC<ColorInspectorProps> = ({
  color,
  onChange,
  zoneLabel,
}) => {
  const normalized = normalizeHex(color);
  const hsv = hexToHsv(normalized);
  const rgb = hexToRgb(normalized);
  const [hexInput, setHexInput] = useState(normalized);
  const svRef = useRef<HTMLDivElement | null>(null);
  const draggingSv = useRef(false);

  useEffect(() => {
    setHexInput(normalized);
  }, [normalized]);

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    if (!svRef.current) return;
    const rect = svRef.current.getBoundingClientRect();
    const s = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
    const v = Math.max(0, Math.min(100, (1 - (clientY - rect.top) / rect.height) * 100));
    onChange(hsvToHex(hsv.h, s, v));
  };

  const handleHexBlur = () => {
    const cleaned = hexInput.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(cleaned)) {
      onChange(normalizeHex(cleaned));
    } else {
      setHexInput(normalized);
    }
  };

  return (
    <div className="space-y-5">
      {/* Active Swatch + Zone Readout */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="h-9 w-9 shrink-0 rounded-lg border border-slate-300 dark:border-slate-600 shadow-xs"
            style={{ backgroundColor: normalized }}
          />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {zoneLabel || 'Selected Zone'}
            </div>
            <div className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {normalized} · rgb({rgb.r}, {rgb.g}, {rgb.b})
            </div>
          </div>
        </div>
        <input
          type="color"
          value={normalized}
          onChange={(e) => onChange(normalizeHex(e.target.value))}
          aria-label="Native color picker"
          className="h-8 w-8 cursor-pointer rounded border border-slate-300 dark:border-slate-700 bg-transparent p-0.5"
        />
      </div>

      {/* Saturation / Value Surface */}
      <div
        ref={svRef}
        className="relative h-40 w-full cursor-crosshair overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 select-none touch-none"
        style={{
          backgroundColor: `hsl(${hsv.h}, 100%, 50%)`,
          backgroundImage:
            'linear-gradient(to top, #000000, transparent), linear-gradient(to right, #FFFFFF, transparent)',
        }}
        onPointerDown={(e) => {
          draggingSv.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateSvFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (draggingSv.current) updateSvFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={() => {
          draggingSv.current = false;
        }}
      >
        <div
          className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(15,23,42,0.5)]"
          style={{
            left: `${hsv.s}%`,
            top: `${100 - hsv.v}%`,
            backgroundColor: normalized,
          }}
        />
      </div>

      {/* Hue Slider */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
          <span>Hue</span>
          <span className="font-mono tabular-nums">{hsv.h}°</span>
        </div>
        <input
          type="range"
          min={0}
          max={359}
          value={hsv.h}
          onChange={(e) => onChange(hsvToHex(Number(e.target.value), Math.max(1, hsv.s), Math.max(5, hsv.v)))}
          className="h-3 w-full cursor-pointer appearance-none rounded-full outline-none"
          style={{
            background:
              'linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)',
          }}
        />
      </div>

      {/* Hex + RGB numeric fields */}
      <div className="grid grid-cols-4 gap-2">
        <label className="col-span-1 space-y-1">
          <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">Hex</span>
          <input
            type="text"
            value={hexInput}
            onChange={(e) => setHexInput(e.target.value)}
            onBlur={handleHexBlur}
            onKeyDown={(e) => e.key === 'Enter' && handleHexBlur()}
            className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#03A9F4] focus:outline-none"
          />
        </label>
        {(['r', 'g', 'b'] as const).map((channel) => (
          <label key={channel} className="space-y-1">
            <span className="block text-[11px] font-medium uppercase text-slate-500 dark:text-slate-400">
              {channel}
            </span>
            <input
              type="number"
              min={0}
              max={255}
              value={rgb[channel]}
              onChange={(e) => {
                const v = Math.max(0, Math.min(255, Number(e.target.value) || 0));
                const next = { ...rgb, [channel]: v };
                onChange(rgbToHex(next.r, next.g, next.b));
              }}
              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#03A9F4] focus:outline-none"
            />
          </label>
        ))}
      </div>

      {/* Calibrated Warm White RGB Presets (crucial for H60A1 main light in RGB mode) */}
      <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Warm White RGB Calibration
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">2200K – 5000K</span>
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {WARM_WHITE_SWATCHES.map((sw) => {
            const active = normalized === sw.hex.toUpperCase();
            return (
              <button
                key={sw.id}
                type="button"
                onClick={() => onChange(sw.hex)}
                title={`${sw.kelvin}K ${sw.name} — ${sw.note}`}
                className={`group flex flex-col items-center gap-1 rounded-md p-1 transition-colors ${
                  active ? 'bg-sky-500/15 ring-1 ring-[#03A9F4]' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span
                  className="h-6 w-full rounded border border-slate-300/70 dark:border-slate-600/70"
                  style={{ backgroundColor: sw.hex }}
                />
                <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400 tabular-nums">
                  {(sw.kelvin / 1000).toFixed(1)}k
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          RGB-tuned whites avoid green/pink shifts on H60A1 LEDs when running dual-zone segment mode.
        </p>
      </div>

      {/* Quick Vibrant Accents */}
      <div className="space-y-2">
        <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          Quick Palette
        </span>
        <div className="grid grid-cols-6 gap-2">
          {ACCENT_SWATCHES.map((hex) => {
            const active = normalized === hex;
            return (
              <button
                key={hex}
                type="button"
                onClick={() => onChange(hex)}
                aria-label={`Select color ${hex}`}
                className={`h-7 rounded-md border transition-transform hover:scale-105 ${
                  active
                    ? 'border-[#03A9F4] ring-2 ring-[#03A9F4]/40'
                    : 'border-slate-300/80 dark:border-slate-700'
                }`}
                style={{ backgroundColor: hex }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
