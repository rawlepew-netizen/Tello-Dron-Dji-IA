import React, { useState } from 'react';
import type { TelemetryPoint } from '../types/tello';

interface TelemetryChartsProps {
  history: TelemetryPoint[];
}

export const TelemetryCharts: React.FC<TelemetryChartsProps> = ({ history }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 620;
  const height = 132;
  const padL = 36;
  const padR = 36;
  const padT = 14;
  const padB = 20;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const points = history.length > 1 ? history : [
    { t: Date.now() - 1000, h: 0, bat: 94, tof: 100, speed: 0 },
    { t: Date.now(), h: 0, bat: 94, tof: 100, speed: 0 },
  ];

  const maxH = Math.max(150, ...points.map((p) => p.h));

  const xFor = (i: number) => padL + (i / Math.max(1, points.length - 1)) * plotW;
  const yForH = (val: number) => padT + plotH - (Math.min(val, maxH) / maxH) * plotH;
  const yForBat = (val: number) => padT + plotH - (Math.max(0, Math.min(val, 100)) / 100) * plotH;

  const hPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yForH(p.h).toFixed(1)}`)
    .join(' ');
  const batPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yForBat(p.bat).toFixed(1)}`)
    .join(' ');

  const activePoint = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : points[points.length - 1];
  const activeX = hoverIdx !== null && points[hoverIdx] ? xFor(hoverIdx) : null;

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-4 text-xs">
          <span className="font-medium text-slate-200">Telemetría Temporal</span>
          <span className="flex items-center gap-1.5 text-cyan-400 font-mono text-[11px]">
            <span className="inline-block w-3 h-0.5 bg-cyan-400" /> Altura (cm)
          </span>
          <span className="flex items-center gap-1.5 text-amber-400 font-mono text-[11px]">
            <span className="inline-block w-3 h-0.5 border-t border-dashed border-amber-400" /> Batería (%)
          </span>
        </div>
        <div className="font-mono tabular-nums text-[11px] text-slate-400">
          ALT <span className="text-cyan-300">{activePoint.h}cm</span> · BAT{' '}
          <span className="text-amber-300">{activePoint.bat}%</span> · ToF{' '}
          <span className="text-slate-200">{activePoint.tof}cm</span>
        </div>
      </div>

      <div className="relative flex-1 min-h-0">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-full select-none"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * width;
            const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
            setHoverIdx(Math.round(ratio * (points.length - 1)));
          }}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal grid lines */}
          {[0, 0.5, 1].map((f) => {
            const y = padT + plotH * f;
            const hLabel = Math.round(maxH * (1 - f));
            const bLabel = Math.round(100 * (1 - f));
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1E293B" strokeWidth="1" />
                <text x={padL - 5} y={y + 3} textAnchor="end" fill="#64748B" fontSize="9" fontFamily="JetBrains Mono">
                  {hLabel}
                </text>
                <text x={width - padR + 5} y={y + 3} textAnchor="start" fill="#92400E" fontSize="9" fontFamily="JetBrains Mono">
                  {bLabel}%
                </text>
              </g>
            );
          })}

          {/* Battery dashed line */}
          <path d={batPath} fill="none" stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="4 3" />

          {/* Altitude solid line */}
          <path d={hPath} fill="none" stroke="#06B6D4" strokeWidth="2" />

          {/* Crosshair */}
          {activeX !== null && (
            <line
              x1={activeX}
              y1={padT}
              x2={activeX}
              y2={padT + plotH}
              stroke="rgba(148,163,184,0.45)"
              strokeWidth="1"
            />
          )}
        </svg>
      </div>
    </div>
  );
};
