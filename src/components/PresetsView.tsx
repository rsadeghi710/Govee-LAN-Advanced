import React, { useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  Play,
  Search,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import type { GoveeDevice, Preset, PresetCategory } from '../types/govee';
import { FixtureThumbnail } from './FixtureVisualizer';

interface PresetsViewProps {
  devices: GoveeDevice[];
  presets: Preset[];
  onApplyPreset: (presetId: string, deviceIds: string[]) => void;
  onToggleFavorite: (preset: Preset) => void;
  onDuplicatePreset: (preset: Preset) => void;
  onDeletePreset: (id: string) => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
}

type FilterKey = 'all' | PresetCategory | 'favorites';

export const PresetsView: React.FC<PresetsViewProps> = ({
  devices,
  presets,
  onApplyPreset,
  onToggleFavorite,
  onDuplicatePreset,
  onDeletePreset,
  onExportBackup,
  onImportBackup,
}) => {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');
  const [targetDeviceIds, setTargetDeviceIds] = useState<string[]>(() => {
    const h60a1 = devices.filter((d) => d.layoutType === 'ceiling_ring_main').map((d) => d.id);
    return h60a1.length > 0 ? h60a1 : devices.slice(0, 1).map((d) => d.id);
  });
  const fileRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    return presets.filter((p) => {
      if (filter === 'favorites' && !p.isFavorite) return false;
      if (filter !== 'all' && filter !== 'favorites' && p.category !== filter) return false;
      if (query.trim()) {
        const q = query.toLowerCase();
        const matchName = p.name.toLowerCase().includes(q);
        const matchDesc = (p.description || '').toLowerCase().includes(q);
        const matchTags = p.tags.some((t) => t.toLowerCase().includes(q));
        return matchName || matchDesc || matchTags;
      }
      return true;
    });
  }, [presets, filter, query]);

  const toggleTarget = (id: string) => {
    setTargetDeviceIds((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id]
    );
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-1">
          {(
            [
              ['all', 'All'],
              ['static', 'Dual-Zone'],
              ['warm_white', 'Warm Whites'],
              ['animation', 'Animations'],
              ['favorites', 'Favorites'],
            ] as Array<[FilterKey, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === key
                  ? 'bg-[#03A9F4] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              placeholder="Search presets..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-48 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
            />
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportBackup(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import</span>
          </button>
          <button
            type="button"
            onClick={onExportBackup}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export</span>
          </button>
        </div>
      </div>

      {/* Target Fixtures Selector */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-500 dark:text-slate-400">Apply to:</span>
        {devices.map((d) => {
          const checked = targetDeviceIds.includes(d.id);
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => toggleTarget(d.id)}
              className={`rounded-md border px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                checked
                  ? 'border-[#03A9F4] bg-sky-500/15 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] text-slate-600 dark:text-slate-400'
              }`}
            >
              {d.name}
            </button>
          );
        })}
      </div>

      {/* Preset Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-12 text-center text-sm text-slate-500 dark:text-slate-400">
          No presets match this filter. Save a custom look from the Studio view or clear your search.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((preset) => (
            <article
              key={preset.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-5 space-y-4"
            >
              <div className="flex items-start gap-4">
                <FixtureThumbnail
                  ringColors={preset.ringColors}
                  mainColor={preset.mainColor}
                  layoutType={preset.layoutType}
                  size={68}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {preset.name}
                    </h3>
                    <button
                      type="button"
                      onClick={() => onToggleFavorite(preset)}
                      aria-label={preset.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                      className="text-slate-400 hover:text-amber-400 shrink-0"
                    >
                      <Star
                        className={`h-4 w-4 ${preset.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
                      />
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                    {preset.description || 'Custom dual-zone lighting preset.'}
                  </p>
                  <div className="mt-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {preset.category === 'warm_white'
                      ? 'Warm White'
                      : preset.category === 'animation'
                      ? 'Animation'
                      : 'Dual-Zone'}{' '}
                    · Ring {preset.ringBrightness}% · Main {preset.mainBrightness}%
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onApplyPreset(preset.id, targetDeviceIds)}
                  className="flex items-center gap-1.5 rounded-lg bg-[#03A9F4] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0288D1] whitespace-nowrap"
                >
                  <Play className="h-3 w-3 fill-current" />
                  <span>{preset.category === 'animation' ? 'Start Loop' : 'Apply'}</span>
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onDuplicatePreset(preset)}
                    title="Duplicate preset"
                    className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeletePreset(preset.id)}
                    title="Delete preset"
                    className="rounded-md p-1.5 text-slate-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
