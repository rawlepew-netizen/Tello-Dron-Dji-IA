import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { RcVector } from '../types/tello';

interface VirtualJoysticksProps {
  disabled?: boolean;
  onChange: (rc: RcVector) => void;
}

interface StickProps {
  title: string;
  xLabel: string;
  yLabel: string;
  xVal: number;
  yVal: number;
  disabled?: boolean;
  onMove: (x: number, y: number) => void;
}

const SingleStick: React.FC<StickProps> = ({
  title,
  xLabel,
  yLabel,
  xVal,
  yVal,
  disabled,
  onMove,
}) => {
  const padRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const updateFromClientPos = useCallback(
    (clientX: number, clientY: number) => {
      const el = padRef.current;
      if (!el || disabled) return;
      const rect = el.getBoundingClientRect();
      const radius = rect.width / 2 - 14;
      const dx = clientX - (rect.left + rect.width / 2);
      const dy = clientY - (rect.top + rect.height / 2);
      const dist = Math.hypot(dx, dy);
      const clampedDist = Math.min(dist, radius);
      const angle = Math.atan2(dy, dx);
      const nx = dist === 0 ? 0 : (Math.cos(angle) * clampedDist) / radius;
      const ny = dist === 0 ? 0 : (Math.sin(angle) * clampedDist) / radius;
      onMove(Math.round(nx * 100), Math.round(-ny * 100));
    },
    [disabled, onMove]
  );

  const handlePointerDown = (e: React.PointerEvent) => {
    if (disabled) return;
    draggingRef.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    updateFromClientPos(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current || disabled) return;
    updateFromClientPos(e.clientX, e.clientY);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
    onMove(0, 0);
  };

  const knobX = (xVal / 100) * 38;
  const knobY = (-yVal / 100) * 38;

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="text-[11px] font-medium tracking-wider uppercase text-slate-400">
        {title}
      </div>
      <div
        ref={padRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`relative h-28 w-28 rounded-full border border-slate-700/80 bg-[#07090E] touch-none select-none ${
          disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-grab active:cursor-grabbing'
        }`}
      >
        <div className="absolute inset-x-3 top-1/2 h-px bg-slate-800" />
        <div className="absolute inset-y-3 left-1/2 w-px bg-slate-800" />
        <div className="absolute inset-5 rounded-full border border-dashed border-slate-800" />
        <div
          style={{ transform: `translate(${knobX}px, ${knobY}px)` }}
          className="absolute left-1/2 top-1/2 -ml-4 -mt-4 h-8 w-8 rounded-full border border-cyan-400/70 bg-cyan-500/20 shadow-[0_0_12px_rgba(6,182,212,0.25)] transition-transform duration-75"
        >
          <div className="absolute inset-2 rounded-full bg-cyan-400" />
        </div>
      </div>
      <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
        <span>
          {xLabel}: <strong className="text-slate-200">{xVal}</strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          {yLabel}: <strong className="text-slate-200">{yVal}</strong>
        </span>
      </div>
    </div>
  );
};

export const VirtualJoysticks: React.FC<VirtualJoysticksProps> = ({ disabled, onChange }) => {
  const [rc, setRc] = useState<RcVector>({ lr: 0, fb: 0, ud: 0, yaw: 0 });
  const keysDown = useRef<Set<string>>(new Set());

  const emit = useCallback(
    (next: RcVector) => {
      setRc(next);
      onChange(next);
    },
    [onChange]
  );

  // Keyboard bindings: W/S (Throttle), A/D (Yaw), Arrow keys (Pitch/Roll)
  useEffect(() => {
    const recomputeFromKeys = () => {
      const k = keysDown.current;
      const ud = (k.has('KeyW') ? 65 : 0) - (k.has('KeyS') ? 65 : 0);
      const yaw = (k.has('KeyD') ? 70 : 0) - (k.has('KeyA') ? 70 : 0);
      const fb = (k.has('ArrowUp') ? 70 : 0) - (k.has('ArrowDown') ? 70 : 0);
      const lr = (k.has('ArrowRight') ? 70 : 0) - (k.has('ArrowLeft') ? 70 : 0);
      emit({ lr, fb, ud, yaw });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (
        ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(
          e.code
        )
      ) {
        e.preventDefault();
        if (!keysDown.current.has(e.code)) {
          keysDown.current.add(e.code);
          recomputeFromKeys();
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (keysDown.current.has(e.code)) {
        keysDown.current.delete(e.code);
        recomputeFromKeys();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [emit]);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <SingleStick
          title="Altitud / Giro"
          xLabel="YAW"
          yLabel="ALT"
          xVal={rc.yaw}
          yVal={rc.ud}
          disabled={disabled}
          onMove={(yaw, ud) => emit({ ...rc, yaw, ud })}
        />
        <SingleStick
          title="Dirección"
          xLabel="ROLL"
          yLabel="PITCH"
          xVal={rc.lr}
          yVal={rc.fb}
          disabled={disabled}
          onMove={(lr, fb) => emit({ ...rc, lr, fb })}
        />
      </div>
      <div className="text-[11px] text-slate-400 flex items-center justify-between border-t border-slate-800/80 pt-2">
        <span>Teclado: W/S/A/D + Flechas</span>
        <span className="font-mono tabular-nums text-cyan-400">
          rc {rc.lr} {rc.fb} {rc.ud} {rc.yaw}
        </span>
      </div>
    </div>
  );
};
