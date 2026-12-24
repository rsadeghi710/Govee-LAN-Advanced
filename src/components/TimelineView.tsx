import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Pause,
  Play,
  Plus,
  Redo2,
  Repeat,
  Save,
  Square,
  Trash2,
  Undo2,
  Wand2,
} from 'lucide-react';
import type {
  ActivePlayback,
  AnimationKeyframe,
  GoveeDevice,
  InterpolationMode,
  LightAnimation,
} from '../types/govee';
import {
  WARM_WHITE_SWATCHES,
  resizeColorArray,
  sampleAnimationFrame,
} from '../types/govee';
import { FixtureThumbnail, FixtureVisualizer } from './FixtureVisualizer';
import { ColorInspector } from './ColorInspector';

interface TimelineViewProps {
  devices: GoveeDevice[];
  animations: LightAnimation[];
  playback: ActivePlayback | null;
  onSaveAnimation: (anim: LightAnimation, isNew: boolean) => Promise<void>;
  onDeleteAnimation: (id: string) => Promise<void>;
  onPlayAnimation: (animId: string, deviceIds: string[]) => Promise<void>;
  onStopAnimation: () => Promise<void>;
  notify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function cloneAnim(a: LightAnimation): LightAnimation {
  return JSON.parse(JSON.stringify(a));
}

export const TimelineView: React.FC<TimelineViewProps> = ({
  devices,
  animations,
  playback,
  onSaveAnimation,
  onDeleteAnimation,
  onPlayAnimation,
  onStopAnimation,
  notify,
}) => {
  const defaultTargets = useMemo(() => {
    const h60a1 = devices.filter((d) => d.layoutType === 'ceiling_ring_main').map((d) => d.id);
    return h60a1.length > 0 ? h60a1 : devices.slice(0, 1).map((d) => d.id);
  }, [devices]);

  const [selectedAnimId, setSelectedAnimId] = useState<string>(animations[0]?.id || '');
  const [draft, setDraft] = useState<LightAnimation | null>(() =>
    animations[0] ? cloneAnim(animations[0]) : null
  );
  const [isNewDraft, setIsNewDraft] = useState(false);
  const [history, setHistory] = useState<LightAnimation[]>([]);
  const [future, setFuture] = useState<LightAnimation[]>([]);
  const [selectedKfId, setSelectedKfId] = useState<string>('');
  const [targetDeviceIds, setTargetDeviceIds] = useState<string[]>(defaultTargets);
  const [expandSegments, setExpandSegments] = useState(false);

  // Local scrub / preview playback
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [playheadMs, setPlayheadMs] = useState(0);
  const previewRaf = useRef<number | null>(null);
  const previewLastTs = useRef<number>(0);

  // Segment editor selection inside keyframe inspector
  const [selectedSegments, setSelectedSegments] = useState<number[]>(
    Array.from({ length: 13 }, (_, i) => i)
  );
  const [mainSelected, setMainSelected] = useState(false);

  useEffect(() => {
    if (!draft && animations.length > 0) {
      setSelectedAnimId(animations[0].id);
      setDraft(cloneAnim(animations[0]));
      setSelectedKfId(animations[0].keyframes[0]?.id || '');
    }
  }, [animations, draft]);

  useEffect(() => {
    if (draft && !selectedKfId && draft.keyframes.length > 0) {
      setSelectedKfId(draft.keyframes[0].id);
    }
  }, [draft, selectedKfId]);

  useEffect(() => {
    if (!previewPlaying || !draft) {
      if (previewRaf.current) cancelAnimationFrame(previewRaf.current);
      return;
    }
    previewLastTs.current = performance.now();
    const tick = (now: number) => {
      const dt = now - previewLastTs.current;
      previewLastTs.current = now;
      setPlayheadMs((prev) => {
        const next = prev + dt;
        if (next >= draft.durationMs) {
          if (draft.loop) return next % draft.durationMs;
          setPreviewPlaying(false);
          return draft.durationMs;
        }
        return next;
      });
      previewRaf.current = requestAnimationFrame(tick);
    };
    previewRaf.current = requestAnimationFrame(tick);
    return () => {
      if (previewRaf.current) cancelAnimationFrame(previewRaf.current);
    };
  }, [previewPlaying, draft]);

  const commitDraft = (next: LightAnimation) => {
    if (draft) {
      setHistory((prev) => [...prev.slice(-24), cloneAnim(draft)]);
      setFuture([]);
    }
    setDraft(next);
  };

  const handleUndo = () => {
    if (history.length === 0 || !draft) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [cloneAnim(draft), ...f]);
    setDraft(prev);
  };

  const handleRedo = () => {
    if (future.length === 0 || !draft) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h, cloneAnim(draft)]);
    setDraft(next);
  };

  const selectAnimation = (anim: LightAnimation) => {
    setPreviewPlaying(false);
    setPlayheadMs(0);
    setIsNewDraft(false);
    setSelectedAnimId(anim.id);
    setDraft(cloneAnim(anim));
    setSelectedKfId(anim.keyframes[0]?.id || '');
    setHistory([]);
    setFuture([]);
  };

  const handleCreateBlank = () => {
    const firstKfId = makeId('kf');
    const secondKfId = makeId('kf');
    const newAnim: LightAnimation = {
      id: makeId('anim'),
      name: 'Custom H60A1 Animation',
      description: 'Dual-zone ring and main light sequence.',
      durationMs: 6000,
      fps: 8,
      loop: true,
      interpolation: 'ease',
      targetLayout: 'ceiling_ring_main',
      isFavorite: false,
      createdAt: new Date().toISOString(),
      keyframes: [
        {
          id: firstKfId,
          timeMs: 0,
          ringColors: Array.from({ length: 13 }, (_, i) => (i % 2 === 0 ? '#03A9F4' : '#38BDF8')),
          mainColor: '#FFB86C',
          ringBrightness: 80,
          mainBrightness: 80,
        },
        {
          id: secondKfId,
          timeMs: 3000,
          ringColors: Array.from({ length: 13 }, (_, i) => (i % 2 === 0 ? '#FF7F3E' : '#FFA64D')),
          mainColor: '#FFC98B',
          ringBrightness: 90,
          mainBrightness: 70,
        },
      ],
    };
    setIsNewDraft(true);
    setSelectedAnimId(newAnim.id);
    setDraft(newAnim);
    setSelectedKfId(firstKfId);
    setPlayheadMs(0);
    setHistory([]);
    setFuture([]);
  };

  const applyTemplate = (kind: 'sunset' | 'warm_breathe' | 'contrast') => {
    if (!draft) return;
    let keyframes: AnimationKeyframe[] = [];
    if (kind === 'sunset') {
      const palette = [
        '#FF6B35', '#FF8547', '#FFA64D', '#F95738', '#EE4266', '#C93B7D',
        '#FF6B35', '#FF8547', '#FFA64D', '#F95738', '#EE4266', '#C93B7D', '#FF7844',
      ];
      keyframes = [
        {
          id: makeId('kf'),
          timeMs: 0,
          ringColors: palette,
          mainColor: '#FFB86C',
          ringBrightness: 85,
          mainBrightness: 80,
        },
        {
          id: makeId('kf'),
          timeMs: Math.round(draft.durationMs / 2),
          ringColors: [...palette.slice(6), ...palette.slice(0, 6)],
          mainColor: '#FFA64D',
          ringBrightness: 92,
          mainBrightness: 72,
        },
      ];
      commitDraft({ ...draft, name: 'Sunset Ring Chase', interpolation: 'wave', keyframes });
    } else if (kind === 'warm_breathe') {
      keyframes = [
        {
          id: makeId('kf'),
          timeMs: 0,
          ringColors: Array.from({ length: 13 }, () => '#FF9338'),
          mainColor: '#FFA64D',
          ringBrightness: 35,
          mainBrightness: 40,
        },
        {
          id: makeId('kf'),
          timeMs: Math.round(draft.durationMs / 2),
          ringColors: Array.from({ length: 13 }, () => '#FFC98B'),
          mainColor: '#FFECD2',
          ringBrightness: 88,
          mainBrightness: 90,
        },
      ];
      commitDraft({ ...draft, name: 'Warm Breathing Pulse', interpolation: 'ease', keyframes });
    } else {
      keyframes = [
        {
          id: makeId('kf'),
          timeMs: 0,
          ringColors: Array.from({ length: 13 }, () => '#03A9F4'),
          mainColor: '#FFB86C',
          ringBrightness: 75,
          mainBrightness: 85,
        },
        {
          id: makeId('kf'),
          timeMs: Math.round(draft.durationMs / 3),
          ringColors: Array.from({ length: 13 }, () => '#8B5CF6'),
          mainColor: '#FFA64D',
          ringBrightness: 75,
          mainBrightness: 75,
        },
        {
          id: makeId('kf'),
          timeMs: Math.round((draft.durationMs * 2) / 3),
          ringColors: Array.from({ length: 13 }, () => '#10B981'),
          mainColor: '#FFC98B',
          ringBrightness: 80,
          mainBrightness: 80,
        },
      ];
      commitDraft({ ...draft, name: 'Dual-Zone Contrast', interpolation: 'ease', keyframes });
    }
    setSelectedKfId(keyframes[0].id);
    notify('Applied animation template', 'info');
  };

  if (!draft) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-12 text-center space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          No animations created yet. Start your first dual-zone H60A1 animation.
        </p>
        <button
          type="button"
          onClick={handleCreateBlank}
          className="inline-flex items-center gap-2 rounded-lg bg-[#03A9F4] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0288D1]"
        >
          <Plus className="h-4 w-4" />
          <span>New Animation</span>
        </button>
      </div>
    );
  }

  const sortedKfs = [...draft.keyframes].sort((a, b) => a.timeMs - b.timeMs);
  const selectedKf = sortedKfs.find((k) => k.id === selectedKfId) || sortedKfs[0];
  const isBackendPlayingThis = playback?.animationId === draft.id;
  const activeTimeMs = isBackendPlayingThis ? playback.progressMs : playheadMs;
  const sampled = sampleAnimationFrame(draft, activeTimeMs, 13);

  const previewDeviceState =
    previewPlaying || isBackendPlayingThis
      ? {
          layoutType: draft.targetLayout,
          segments: sampled.ringColors,
          mainColor: sampled.mainColor,
          power: true,
          brightness: 100,
          ringBrightness: sampled.ringBrightness,
          mainBrightness: sampled.mainBrightness,
          segmentCount: 13,
        }
      : {
          layoutType: draft.targetLayout,
          segments: selectedKf ? resizeColorArray(selectedKf.ringColors, 13) : sampled.ringColors,
          mainColor: selectedKf ? selectedKf.mainColor : sampled.mainColor,
          power: true,
          brightness: 100,
          ringBrightness: selectedKf ? selectedKf.ringBrightness : sampled.ringBrightness,
          mainBrightness: selectedKf ? selectedKf.mainBrightness : sampled.mainBrightness,
          segmentCount: 13,
        };

  const updateSelectedKf = (patch: Partial<AnimationKeyframe>) => {
    if (!selectedKf) return;
    const nextKfs = draft.keyframes.map((k) => (k.id === selectedKf.id ? { ...k, ...patch } : k));
    commitDraft({ ...draft, keyframes: nextKfs });
  };

  const handleAddKeyframe = () => {
    const newId = makeId('kf');
    const timeMs = Math.max(0, Math.min(draft.durationMs - 100, Math.round(playheadMs)));
    const snap = sampleAnimationFrame(draft, timeMs, 13);
    const kf: AnimationKeyframe = {
      id: newId,
      timeMs,
      ringColors: snap.ringColors,
      mainColor: snap.mainColor,
      ringBrightness: snap.ringBrightness,
      mainBrightness: snap.mainBrightness,
    };
    commitDraft({ ...draft, keyframes: [...draft.keyframes, kf] });
    setSelectedKfId(newId);
    notify(`Added keyframe at ${(timeMs / 1000).toFixed(1)}s`, 'info');
  };

  const handleDuplicateKeyframe = () => {
    if (!selectedKf) return;
    const newId = makeId('kf');
    const nextTime = Math.min(draft.durationMs - 100, selectedKf.timeMs + 800);
    const copy: AnimationKeyframe = {
      ...JSON.parse(JSON.stringify(selectedKf)),
      id: newId,
      timeMs: nextTime,
    };
    commitDraft({ ...draft, keyframes: [...draft.keyframes, copy] });
    setSelectedKfId(newId);
  };

  const handleDeleteKeyframe = () => {
    if (!selectedKf || draft.keyframes.length <= 1) {
      notify('An animation needs at least one keyframe.', 'error');
      return;
    }
    const nextKfs = draft.keyframes.filter((k) => k.id !== selectedKf.id);
    commitDraft({ ...draft, keyframes: nextKfs });
    setSelectedKfId(nextKfs[0]?.id || '');
  };

  const handleKfColorChange = (hex: string) => {
    if (!selectedKf) return;
    const nextRing = resizeColorArray(selectedKf.ringColors, 13);
    let nextMain = selectedKf.mainColor;
    if (selectedSegments.length > 0) {
      for (const idx of selectedSegments) {
        if (idx >= 0 && idx < nextRing.length) nextRing[idx] = hex;
      }
    }
    if (mainSelected) {
      nextMain = hex;
    }
    updateSelectedKf({ ringColors: nextRing, mainColor: nextMain });
  };

  const handleSave = async () => {
    await onSaveAnimation(draft, isNewDraft);
    setIsNewDraft(false);
    setSelectedAnimId(draft.id);
  };

  const ringGradientStops = Array.from({ length: 16 }, (_, i) => {
    const pct = (i / 15) * 100;
    const frame = sampleAnimationFrame(draft, (i / 15) * draft.durationMs, 13);
    return `${frame.ringColors[0]} ${pct.toFixed(1)}%`;
  }).join(', ');

  const mainGradientStops = Array.from({ length: 16 }, (_, i) => {
    const pct = (i / 15) * 100;
    const frame = sampleAnimationFrame(draft, (i / 15) * draft.durationMs, 13);
    return `${frame.mainColor} ${pct.toFixed(1)}%`;
  }).join(', ');

  const activePickerColor =
    mainSelected && selectedSegments.length === 0
      ? selectedKf?.mainColor || '#FFB86C'
      : selectedKf?.ringColors[selectedSegments[0] || 0] || '#FFB86C';

  const scrubTimeline = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setPlayheadMs(Math.round(ratio * draft.durationMs));
  };

  return (
    <div className="space-y-6">
      {/* Animation Selector & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-1">
          {animations.map((anim) => {
            const active = !isNewDraft && anim.id === selectedAnimId;
            return (
              <button
                key={anim.id}
                type="button"
                onClick={() => selectAnimation(anim)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#03A9F4] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {anim.name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={handleCreateBlank}
            className="flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-[#0284C7] dark:text-[#38BDF8] hover:bg-sky-500/10 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleUndo}
            disabled={history.length === 0}
            title="Undo"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-2 text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={future.length === 0}
            title="Redo"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-2 text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="flex items-center gap-2 rounded-lg bg-[#03A9F4] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0288D1] whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Save Animation</span>
          </button>
        </div>
      </div>

      {/* Animation Metadata & Playback Transport */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-5 space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <label className="lg:col-span-4 space-y-1">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Animation Name
            </span>
            <input
              type="text"
              value={draft.name}
              onChange={(e) => commitDraft({ ...draft, name: e.target.value })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
            />
          </label>
          <label className="lg:col-span-2 space-y-1">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Duration (sec)
            </span>
            <input
              type="number"
              min={1}
              max={60}
              step={0.5}
              value={Number((draft.durationMs / 1000).toFixed(1))}
              onChange={(e) =>
                commitDraft({ ...draft, durationMs: Math.max(1000, Math.round(Number(e.target.value || 4) * 1000)) })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 tabular-nums focus:border-[#03A9F4] focus:outline-none"
            />
          </label>
          <label className="lg:col-span-2 space-y-1">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Transition
            </span>
            <select
              value={draft.interpolation}
              onChange={(e) =>
                commitDraft({ ...draft, interpolation: e.target.value as InterpolationMode })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-[#03A9F4] focus:outline-none"
            >
              <option value="linear">Linear Fade</option>
              <option value="ease">Ease In-Out</option>
              <option value="wave">Wave Shift</option>
              <option value="step">Step / Hold</option>
            </select>
          </label>
          <label className="lg:col-span-2 space-y-1">
            <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
              <span>LAN FPS</span>
              <span className="font-mono tabular-nums">{draft.fps} fps</span>
            </div>
            <input
              type="range"
              min={1}
              max={20}
              value={draft.fps}
              onChange={(e) => commitDraft({ ...draft, fps: Number(e.target.value) })}
              className="ha-slider w-full mt-2"
            />
          </label>
          <div className="lg:col-span-2 flex items-center gap-2 justify-end">
            <button
              type="button"
              onClick={() => commitDraft({ ...draft, loop: !draft.loop })}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap ${
                draft.loop
                  ? 'border-[#03A9F4] bg-sky-500/15 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Repeat className="h-3.5 w-3.5" />
              <span>Loop</span>
            </button>
            {!isNewDraft && (
              <button
                type="button"
                onClick={async () => {
                  await onDeleteAnimation(draft.id);
                  setDraft(null);
                }}
                title="Delete Animation"
                className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-slate-500 hover:text-rose-500 hover:border-rose-300"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Transport & Device Targets */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewPlaying((p) => !p)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              {previewPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{previewPlaying ? 'Pause Preview' : 'Preview'}</span>
            </button>

            {isBackendPlayingThis ? (
              <button
                type="button"
                onClick={() => void onStopAnimation()}
                className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-600 whitespace-nowrap"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>Stop Live</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  await handleSave();
                  await onPlayAnimation(draft.id, targetDeviceIds);
                }}
                className="flex items-center gap-1.5 rounded-lg bg-[#03A9F4] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0288D1] whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Play on Lights</span>
              </button>
            )}

            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums pl-2">
              {(activeTimeMs / 1000).toFixed(2)}s / {(draft.durationMs / 1000).toFixed(1)}s
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">Templates:</span>
            <button
              type="button"
              onClick={() => applyTemplate('sunset')}
              className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              <Wand2 className="h-3 w-3" /> Sunset
            </button>
            <button
              type="button"
              onClick={() => applyTemplate('warm_breathe')}
              className="rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              Warm Breathe
            </button>
            <button
              type="button"
              onClick={() => applyTemplate('contrast')}
              className="rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              Dual Contrast
            </button>
          </div>
        </div>

        {/* Target Devices Checkboxes */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400 mr-1">Target fixtures:</span>
          {devices.map((d) => {
            const checked = targetDeviceIds.includes(d.id);
            return (
              <button
                key={d.id}
                type="button"
                onClick={() =>
                  setTargetDeviceIds((prev) =>
                    prev.includes(d.id)
                      ? prev.length > 1
                        ? prev.filter((id) => id !== d.id)
                        : prev
                      : [...prev, d.id]
                  )
                }
                className={`rounded-md border px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  checked
                    ? 'border-[#03A9F4] bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                {d.name}
              </button>
            );
          })}
        </div>

        {/* Multi-Track Timeline Canvas */}
        <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141923] p-4">
          <div className="flex items-center justify-between mb-2">
            <button
              type="button"
              onClick={() => setExpandSegments((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
            >
              {expandSegments ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <span>{expandSegments ? 'Hide 13 Ring Segment Tracks' : 'Show Individual Ring Segments'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleAddKeyframe}
                className="flex items-center gap-1 rounded-md bg-[#03A9F4]/15 px-2.5 py-1 text-xs font-medium text-[#0284C7] dark:text-[#38BDF8] hover:bg-[#03A9F4]/25"
              >
                <Plus className="h-3.5 w-3.5" /> Add Keyframe
              </button>
              <button
                type="button"
                onClick={handleDuplicateKeyframe}
                className="flex items-center gap-1 rounded-md bg-slate-200/70 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <Copy className="h-3 w-3" /> Duplicate
              </button>
              <button
                type="button"
                onClick={handleDeleteKeyframe}
                className="flex items-center gap-1 rounded-md bg-slate-200/70 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="h-3 w-3" /> Delete
              </button>
            </div>
          </div>

          <div className="grid grid-cols-[120px_1fr] gap-3 items-center">
            {/* Time Ruler */}
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Timeline</div>
            <div
              className="relative h-6 cursor-pointer border-b border-slate-200 dark:border-slate-700"
              onClick={scrubTimeline}
            >
              {[0, 0.25, 0.5, 0.75, 1].map((frac) => (
                <span
                  key={frac}
                  className="absolute top-0 -translate-x-1/2 font-mono text-[10px] text-slate-400 tabular-nums"
                  style={{ left: `${frac * 100}%` }}
                >
                  {((draft.durationMs * frac) / 1000).toFixed(1)}s
                </span>
              ))}
              {/* Playhead indicator */}
              <div
                className="pointer-events-none absolute top-0 h-5 w-0.5 bg-[#03A9F4]"
                style={{ left: `${Math.min(100, (activeTimeMs / draft.durationMs) * 100)}%` }}
              />
            </div>

            {/* Outer Ring Track */}
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">Outer Ring</div>
            <div
              className="relative h-12 cursor-pointer rounded-lg border border-slate-300 dark:border-slate-700 overflow-visible"
              style={{ background: `linear-gradient(to right, ${ringGradientStops})` }}
              onClick={scrubTimeline}
            >
              {sortedKfs.map((kf) => {
                const leftPct = (kf.timeMs / draft.durationMs) * 100;
                const active = kf.id === selectedKf?.id;
                return (
                  <button
                    key={kf.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedKfId(kf.id);
                      setPlayheadMs(kf.timeMs);
                    }}
                    title={`Keyframe ${(kf.timeMs / 1000).toFixed(1)}s`}
                    className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 p-0.5 transition-transform ${
                      active
                        ? 'z-20 scale-115 border-[#03A9F4] bg-white shadow-md'
                        : 'z-10 border-white bg-slate-900/70 hover:scale-110'
                    }`}
                    style={{ left: `${leftPct}%` }}
                  >
                    <FixtureThumbnail
                      ringColors={kf.ringColors}
                      mainColor={kf.mainColor}
                      size={24}
                    />
                  </button>
                );
              })}
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-[#03A9F4] z-10"
                style={{ left: `${Math.min(100, (activeTimeMs / draft.durationMs) * 100)}%` }}
              />
            </div>

            {/* Main Panel Track */}
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">Main Light</div>
            <div
              className="relative h-9 cursor-pointer rounded-lg border border-slate-300 dark:border-slate-700 overflow-visible"
              style={{ background: `linear-gradient(to right, ${mainGradientStops})` }}
              onClick={scrubTimeline}
            >
              {sortedKfs.map((kf) => {
                const leftPct = (kf.timeMs / draft.durationMs) * 100;
                const active = kf.id === selectedKf?.id;
                return (
                  <button
                    key={kf.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedKfId(kf.id);
                      setPlayheadMs(kf.timeMs);
                      setMainSelected(true);
                      setSelectedSegments([]);
                    }}
                    className={`absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2 transition-transform ${
                      active ? 'z-20 scale-125 border-[#03A9F4]' : 'z-10 border-slate-900/70'
                    }`}
                    style={{ left: `${leftPct}%`, backgroundColor: kf.mainColor }}
                    title={`Main ${(kf.timeMs / 1000).toFixed(1)}s: ${kf.mainColor} (${kf.mainBrightness}%)`}
                  />
                );
              })}
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-[#03A9F4] z-10"
                style={{ left: `${Math.min(100, (activeTimeMs / draft.durationMs) * 100)}%` }}
              />
            </div>

            {/* Expandable Individual Ring Segment Rows */}
            {expandSegments &&
              Array.from({ length: 13 }, (_, segIdx) => {
                const stops = Array.from({ length: 12 }, (_, step) => {
                  const pct = (step / 11) * 100;
                  const f = sampleAnimationFrame(draft, (step / 11) * draft.durationMs, 13);
                  return `${f.ringColors[segIdx]} ${pct.toFixed(1)}%`;
                }).join(', ');
                return (
                  <React.Fragment key={segIdx}>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Segment {String(segIdx + 1).padStart(2, '0')}
                    </div>
                    <div
                      className="h-3.5 rounded-sm border border-slate-200 dark:border-slate-800"
                      style={{ background: `linear-gradient(to right, ${stops})` }}
                    />
                  </React.Fragment>
                );
              })}
          </div>
        </div>
      </section>

      {/* Keyframe Preview & Editor Split */}
      {selectedKf && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="font-[var(--font-display)] text-base font-semibold text-slate-900 dark:text-slate-100">
                  {previewPlaying || isBackendPlayingThis
                    ? 'Live Animation Preview'
                    : `Editing Keyframe at ${(selectedKf.timeMs / 1000).toFixed(1)}s`}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Click segments or the center main panel below to author this keyframe.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSegments(Array.from({ length: 13 }, (_, i) => i));
                    setMainSelected(false);
                  }}
                  className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Ring
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSegments([]);
                    setMainSelected(true);
                  }}
                  className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Main
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSegments(Array.from({ length: 13 }, (_, i) => i));
                    setMainSelected(true);
                  }}
                  className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Both
                </button>
              </div>
            </div>

            <div className="flex justify-center rounded-xl bg-slate-50 dark:bg-[#141923] border border-slate-100 dark:border-slate-800 py-5">
              <FixtureVisualizer
                device={previewDeviceState}
                selectedSegments={selectedSegments}
                mainSelected={mainSelected}
                onSelectSegment={(idx, add) => {
                  if (add) {
                    setSelectedSegments((prev) =>
                      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
                    );
                  } else {
                    setSelectedSegments([idx]);
                    setMainSelected(false);
                  }
                }}
                onSelectMain={(add) => {
                  if (add) setMainSelected((p) => !p);
                  else {
                    setMainSelected(true);
                    setSelectedSegments([]);
                  }
                }}
                size={290}
              />
            </div>

            {/* Keyframe timing & brightness sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <label className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Timestamp</span>
                  <span className="font-mono text-slate-500 tabular-nums">
                    {(selectedKf.timeMs / 1000).toFixed(1)}s
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, draft.durationMs - 100)}
                  step={100}
                  value={selectedKf.timeMs}
                  onChange={(e) => updateSelectedKf({ timeMs: Number(e.target.value) })}
                  className="ha-slider w-full"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Ring Brightness</span>
                  <span className="font-mono text-slate-500 tabular-nums">
                    {selectedKf.ringBrightness}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={selectedKf.ringBrightness}
                  onChange={(e) => updateSelectedKf({ ringBrightness: Number(e.target.value) })}
                  className="ha-slider w-full"
                />
              </label>

              <label className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Main Brightness</span>
                  <span className="font-mono text-slate-500 tabular-nums">
                    {selectedKf.mainBrightness}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={selectedKf.mainBrightness}
                  onChange={(e) => updateSelectedKf({ mainBrightness: Number(e.target.value) })}
                  className="ha-slider w-full"
                />
              </label>
            </div>
          </section>

          <aside className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-6 space-y-4">
            <h3 className="font-[var(--font-display)] text-base font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-100 dark:border-slate-800">
              Keyframe Color
            </h3>
            <ColorInspector
              color={activePickerColor}
              onChange={handleKfColorChange}
              zoneLabel={
                mainSelected && selectedSegments.length === 0
                  ? 'Main Panel'
                  : selectedSegments.length === 13
                  ? `Outer Ring${mainSelected ? ' + Main' : ''}`
                  : `${selectedSegments.length} Ring Seg(s)${mainSelected ? ' + Main' : ''}`
              }
            />
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => updateSelectedKf({ mainColor: WARM_WHITE_SWATCHES[2].hex })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Reset Main Panel to 2700K Warm White
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
