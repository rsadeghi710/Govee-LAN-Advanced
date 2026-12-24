import React, { useMemo, useRef, useState } from 'react';
import type { DeviceLayoutType, GoveeDevice } from '../types/govee';
import { hexToRgb } from '../types/govee';

interface VisualizerProps {
  device: Pick<
    GoveeDevice,
    'layoutType' | 'segments' | 'mainColor' | 'power' | 'brightness' | 'ringBrightness' | 'mainBrightness' | 'segmentCount'
  >;
  selectedSegments: number[];
  mainSelected: boolean;
  onSelectSegment: (index: number, additive: boolean) => void;
  onSelectMain: (additive: boolean) => void;
  paintMode?: boolean;
  activeColor?: string;
  onPaintSegment?: (index: number) => void;
  size?: number;
  showLabels?: boolean;
}

function describeArcSegment(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startAngleDeg: number,
  endAngleDeg: number
): string {
  const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const x1 = cx + outerR * Math.cos(toRad(startAngleDeg));
  const y1 = cy + outerR * Math.sin(toRad(startAngleDeg));
  const x2 = cx + outerR * Math.cos(toRad(endAngleDeg));
  const y2 = cy + outerR * Math.sin(toRad(endAngleDeg));
  const x3 = cx + innerR * Math.cos(toRad(endAngleDeg));
  const y3 = cy + innerR * Math.sin(toRad(endAngleDeg));
  const x4 = cx + innerR * Math.cos(toRad(startAngleDeg));
  const y4 = cy + innerR * Math.sin(toRad(startAngleDeg));
  const largeArc = endAngleDeg - startAngleDeg > 180 ? 1 : 0;

  return [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function effectiveRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0.06, Math.min(1, alpha)).toFixed(3)})`;
}

export const FixtureVisualizer: React.FC<VisualizerProps> = ({
  device,
  selectedSegments,
  mainSelected,
  onSelectSegment,
  onSelectMain,
  paintMode = false,
  onPaintSegment,
  size = 360,
  showLabels = true,
}) => {
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const count = Math.max(1, device.segments.length || device.segmentCount || 13);
  const ringFactor = device.power ? Math.max(0.12, (device.brightness / 100) * (device.ringBrightness / 100)) : 0.05;
  const mainFactor = device.power ? Math.max(0.12, (device.brightness / 100) * (device.mainBrightness / 100)) : 0.05;

  const avgRingGlow = useMemo(() => {
    if (!device.power || device.segments.length === 0) return 'transparent';
    let r = 0,
      g = 0,
      b = 0;
    for (const hex of device.segments) {
      const rgb = hexToRgb(hex);
      r += rgb.r;
      g += rgb.g;
      b += rgb.b;
    }
    r = Math.round(r / device.segments.length);
    g = Math.round(g / device.segments.length);
    b = Math.round(b / device.segments.length);
    return `rgba(${r}, ${g}, ${b}, ${(ringFactor * 0.36).toFixed(3)})`;
  }, [device.segments, device.power, ringFactor]);

  const handleSegmentDown = (idx: number, e: React.PointerEvent) => {
    e.stopPropagation();
    if (paintMode && onPaintSegment) {
      setDragging(true);
      onPaintSegment(idx);
    } else {
      onSelectSegment(idx, e.shiftKey || e.metaKey || e.ctrlKey);
    }
  };

  const handleSegmentEnter = (idx: number) => {
    if (dragging && paintMode && onPaintSegment) {
      onPaintSegment(idx);
    }
  };

  if (device.layoutType === 'ceiling_ring_main') {
    const cx = 180;
    const cy = 180;
    const outerR = 148;
    const innerR = 114;
    const mainR = 96;
    const gapDeg = count > 1 ? 2.4 : 0;
    const stepDeg = 360 / count;

    return (
      <div
        className="relative flex items-center justify-center select-none"
        onPointerUp={() => setDragging(false)}
        onPointerLeave={() => setDragging(false)}
      >
        {/* Subtle ambient halo representing physical ceiling wash */}
        <div
          className="pointer-events-none absolute rounded-full transition-all duration-300"
          style={{
            width: size * 0.92,
            height: size * 0.92,
            background: device.power
              ? `radial-gradient(circle, ${effectiveRgba(device.mainColor, mainFactor * 0.28)} 0%, ${avgRingGlow} 55%, transparent 74%)`
              : 'transparent',
          }}
        />
        <svg
          ref={svgRef}
          viewBox="0 0 360 360"
          width={size}
          height={size}
          className="relative z-10 max-w-full h-auto touch-none"
          role="img"
          aria-label="H60A1 Ceiling Light dual-zone visualizer"
        >
          <defs>
            <radialGradient id="h60a1-main-grad" cx="50%" cy="46%" r="54%">
              <stop
                offset="0%"
                stopColor={device.power ? device.mainColor : '#334155'}
                stopOpacity={device.power ? Math.max(0.28, mainFactor) : 0.35}
              />
              <stop
                offset="78%"
                stopColor={device.power ? device.mainColor : '#1E293B'}
                stopOpacity={device.power ? Math.max(0.18, mainFactor * 0.85) : 0.3}
              />
              <stop
                offset="100%"
                stopColor={device.power ? device.mainColor : '#0F172A'}
                stopOpacity={device.power ? Math.max(0.12, mainFactor * 0.68) : 0.4}
              />
            </radialGradient>
            <filter id="seg-glow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Outer aluminum housing bezel */}
          <circle
            cx={cx}
            cy={cy}
            r={157}
            className="fill-slate-200 dark:fill-slate-800 stroke-slate-300 dark:stroke-slate-700"
            strokeWidth="1.5"
          />
          <circle
            cx={cx}
            cy={cy}
            r={151}
            className="fill-slate-900/90 dark:fill-slate-950"
          />

          {/* 13 Individually Addressable Outer Ring Segments */}
          {Array.from({ length: count }, (_, idx) => {
            const start = idx * stepDeg + gapDeg / 2;
            const end = (idx + 1) * stepDeg - gapDeg / 2;
            const midDeg = (start + end) / 2;
            const rad = ((midDeg - 90) * Math.PI) / 180;
            const labelX = cx + 131 * Math.cos(rad);
            const labelY = cy + 131 * Math.sin(rad);
            const color = device.segments[idx] || '#FFB86C';
            const isSelected = selectedSegments.includes(idx);

            return (
              <g
                key={idx}
                className="cursor-pointer"
                onPointerDown={(e) => handleSegmentDown(idx, e)}
                onPointerEnter={() => handleSegmentEnter(idx)}
              >
                <path
                  d={describeArcSegment(cx, cy, innerR, outerR, start, end)}
                  fill={device.power ? color : '#334155'}
                  fillOpacity={device.power ? Math.max(0.25, ringFactor) : 0.35}
                  filter={device.power && ringFactor > 0.35 ? 'url(#seg-glow)' : undefined}
                  stroke={isSelected ? '#03A9F4' : 'rgba(15,23,42,0.45)'}
                  strokeWidth={isSelected ? 3.2 : 1}
                  className="transition-[fill,fill-opacity,stroke] duration-150"
                />
                {isSelected && (
                  <path
                    d={describeArcSegment(cx, cy, innerR + 1, outerR - 1, start + 0.4, end - 0.4)}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="1.2"
                    strokeOpacity="0.9"
                    pointerEvents="none"
                  />
                )}
                {showLabels && (
                  <text
                    x={labelX}
                    y={labelY}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className="pointer-events-none font-mono text-[10px] font-semibold"
                    fill={device.power ? 'rgba(15,23,42,0.78)' : 'rgba(148,163,184,0.8)'}
                  >
                    {idx + 1}
                  </text>
                )}
              </g>
            );
          })}

          {/* Inner trim ring separating outer ring and main light */}
          <circle
            cx={cx}
            cy={cy}
            r={107}
            className="fill-slate-100 dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700"
            strokeWidth="1.5"
          />

          {/* Main Light Center Diffuser Panel */}
          <g
            className="cursor-pointer"
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelectMain(e.shiftKey || e.metaKey || e.ctrlKey);
            }}
          >
            <circle
              cx={cx}
              cy={cy}
              r={mainR}
              fill="url(#h60a1-main-grad)"
              stroke={mainSelected ? '#03A9F4' : 'rgba(148,163,184,0.35)'}
              strokeWidth={mainSelected ? 3.5 : 1.5}
              className="transition-all duration-200"
            />
            {mainSelected && (
              <circle
                cx={cx}
                cy={cy}
                r={mainR - 3}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="1.2"
                strokeOpacity="0.85"
                pointerEvents="none"
              />
            )}
            <text
              x={cx}
              y={cy - 8}
              textAnchor="middle"
              className="pointer-events-none text-[11px] font-semibold tracking-wide"
              fill={device.power ? 'rgba(15,23,42,0.72)' : 'rgba(203,213,225,0.85)'}
            >
              MAIN PANEL
            </text>
            <text
              x={cx}
              y={cy + 12}
              textAnchor="middle"
              className="pointer-events-none font-mono text-[13px] font-medium tabular-nums"
              fill={device.power ? 'rgba(15,23,42,0.85)' : 'rgba(148,163,184,0.9)'}
            >
              {device.power ? `${device.mainBrightness}% · ${device.mainColor}` : 'OFF'}
            </text>
          </g>
        </svg>
      </div>
    );
  }

  if (device.layoutType === 'strip') {
    return (
      <div
        className="w-full max-w-2xl py-8 px-4 select-none"
        onPointerUp={() => setDragging(false)}
        onPointerLeave={() => setDragging(false)}
      >
        <div className="relative rounded-2xl border border-slate-300 dark:border-slate-700 bg-slate-900 p-5 shadow-inner">
          <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
            {Array.from({ length: count }, (_, idx) => {
              const color = device.segments[idx] || '#03A9F4';
              const isSelected = selectedSegments.includes(idx);
              return (
                <button
                  key={idx}
                  type="button"
                  onPointerDown={(e) => handleSegmentDown(idx, e)}
                  onPointerEnter={() => handleSegmentEnter(idx)}
                  className={`relative h-14 rounded-md transition-transform duration-150 focus:outline-none ${
                    isSelected ? 'ring-2 ring-[#03A9F4] ring-offset-2 ring-offset-slate-900 scale-[1.03]' : ''
                  }`}
                  style={{
                    backgroundColor: device.power ? color : '#334155',
                    opacity: device.power ? Math.max(0.25, ringFactor) : 0.4,
                    boxShadow:
                      device.power && ringFactor > 0.25
                        ? `0 0 18px ${effectiveRgba(color, ringFactor * 0.55)}`
                        : undefined,
                  }}
                  title={`Segment ${idx + 1}: ${color}`}
                >
                  {showLabels && (
                    <span className="font-mono text-[10px] font-semibold text-slate-950/75 tabular-nums">
                      {idx + 1}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (device.layoutType === 'bar') {
    const half = Math.ceil(count / 2);
    const left = device.segments.slice(0, half);
    const right = device.segments.slice(half);
    return (
      <div
        className="flex items-center justify-center gap-16 py-6 select-none"
        onPointerUp={() => setDragging(false)}
        onPointerLeave={() => setDragging(false)}
      >
        {[left, right].map((col, colIdx) => (
          <div key={colIdx} className="flex flex-col items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {colIdx === 0 ? 'Left Bar' : 'Right Bar'}
            </span>
            <div className="flex flex-col-reverse gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-900 p-2.5">
              {col.map((color, rowIdx) => {
                const idx = colIdx === 0 ? rowIdx : half + rowIdx;
                const isSelected = selectedSegments.includes(idx);
                return (
                  <button
                    key={idx}
                    type="button"
                    onPointerDown={(e) => handleSegmentDown(idx, e)}
                    onPointerEnter={() => handleSegmentEnter(idx)}
                    className={`h-9 w-12 rounded-md transition-transform ${
                      isSelected ? 'ring-2 ring-[#03A9F4] ring-offset-2 ring-offset-slate-900' : ''
                    }`}
                    style={{
                      backgroundColor: device.power ? color : '#334155',
                      opacity: device.power ? Math.max(0.25, ringFactor) : 0.35,
                      boxShadow:
                        device.power ? `0 0 16px ${effectiveRgba(color, ringFactor * 0.5)}` : undefined,
                    }}
                  >
                    {showLabels && (
                      <span className="font-mono text-[10px] font-semibold text-slate-950/75">{idx + 1}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (device.layoutType === 'matrix') {
    const cols = Math.max(2, Math.ceil(Math.sqrt(count)));
    return (
      <div
        className="w-full max-w-md py-4 select-none"
        onPointerUp={() => setDragging(false)}
        onPointerLeave={() => setDragging(false)}
      >
        <div
          className="grid gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-900 p-4"
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: count }, (_, idx) => {
            const color = device.segments[idx] || '#03A9F4';
            const isSelected = selectedSegments.includes(idx);
            return (
              <button
                key={idx}
                type="button"
                onPointerDown={(e) => handleSegmentDown(idx, e)}
                onPointerEnter={() => handleSegmentEnter(idx)}
                className={`aspect-square rounded-lg transition-transform ${
                  isSelected ? 'ring-2 ring-[#03A9F4] ring-offset-2 ring-offset-slate-900' : ''
                }`}
                style={{
                  backgroundColor: device.power ? color : '#334155',
                  opacity: device.power ? Math.max(0.25, ringFactor) : 0.35,
                }}
              >
                {showLabels && (
                  <span className="font-mono text-[10px] font-semibold text-slate-950/70">{idx + 1}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Single-zone bulb layout
  const bulbColor = device.mainColor || device.segments[0] || '#FFC98B';
  return (
    <div className="relative flex flex-col items-center justify-center py-6 select-none">
      <div
        className="pointer-events-none absolute h-64 w-64 rounded-full transition-all duration-300"
        style={{
          background: device.power
            ? `radial-gradient(circle, ${effectiveRgba(bulbColor, mainFactor * 0.4)} 0%, transparent 70%)`
            : 'transparent',
        }}
      />
      <button
        type="button"
        onClick={() => onSelectMain(false)}
        className={`relative z-10 flex h-44 w-44 items-center justify-center rounded-full border-4 transition-all ${
          mainSelected
            ? 'border-[#03A9F4]'
            : 'border-slate-300 dark:border-slate-700'
        }`}
        style={{
          backgroundColor: device.power ? bulbColor : '#334155',
          opacity: device.power ? Math.max(0.25, mainFactor) : 0.45,
          boxShadow: device.power ? `0 0 42px ${effectiveRgba(bulbColor, mainFactor * 0.55)}` : undefined,
        }}
      >
        <span className="font-mono text-sm font-semibold text-slate-900/80 tabular-nums">
          {device.power ? bulbColor : 'OFF'}
        </span>
      </button>
      <div className="h-9 w-16 -mt-2 rounded-b-lg bg-slate-300 dark:bg-slate-700 border border-slate-400/50 dark:border-slate-600" />
    </div>
  );
};

/**
 * Compact SVG thumbnail preview for preset cards and timeline keyframes.
 */
export const FixtureThumbnail: React.FC<{
  ringColors: string[];
  mainColor: string;
  layoutType?: DeviceLayoutType;
  size?: number;
}> = ({ ringColors, mainColor, layoutType = 'ceiling_ring_main', size = 64 }) => {
  const colors = ringColors.length > 0 ? ringColors : [mainColor];

  if (layoutType === 'strip' || layoutType === 'bar') {
    return (
      <div
        className="flex items-center gap-0.5 rounded-md bg-slate-900 p-1.5"
        style={{ width: size, height: Math.max(24, size * 0.4) }}
      >
        {colors.slice(0, 10).map((c, i) => (
          <span key={i} className="h-full flex-1 rounded-xs" style={{ backgroundColor: c }} />
        ))}
      </div>
    );
  }

  const cx = 32;
  const cy = 32;
  const count = Math.min(16, Math.max(1, colors.length));
  const step = 360 / count;
  const gap = count > 1 ? 3 : 0;

  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className="shrink-0" aria-hidden="true">
      <circle cx={cx} cy={cy} r={30} className="fill-slate-900" />
      {colors.slice(0, count).map((c, i) => (
        <path
          key={i}
          d={describeArcSegment(cx, cy, 20.5, 28.5, i * step + gap / 2, (i + 1) * step - gap / 2)}
          fill={c}
        />
      ))}
      <circle cx={cx} cy={cy} r={16.5} fill={mainColor} stroke="rgba(15,23,42,0.5)" strokeWidth="1" />
    </svg>
  );
};
