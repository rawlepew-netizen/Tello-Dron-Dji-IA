import React, { useState } from 'react';
import { Send, Trash2 } from 'lucide-react';
import type { SdkLogEntry } from '../types/tello';

interface SdkConsolePanelProps {
  logs: SdkLogEntry[];
  onExecuteCommand: (cmd: string) => Promise<string>;
  onClearLogs: () => void;
}

const SDK_COMMANDS = [
  { cmd: 'command', desc: 'Activa el modo SDK (obligatorio al iniciar)' },
  { cmd: 'streamon', desc: 'Inicia transmisión de video H.264 por UDP 11111' },
  { cmd: 'takeoff', desc: 'Despegue automático a ~80-100 cm' },
  { cmd: 'land', desc: 'Aterrizaje automático vertical' },
  { cmd: 'emergency', desc: 'Corte inmediato de motores' },
  { cmd: 'up 40', desc: 'Subir 40 cm (rango 20–500)' },
  { cmd: 'down 40', desc: 'Bajar 40 cm (rango 20–500)' },
  { cmd: 'forward 60', desc: 'Avanzar 60 cm (rango 20–500)' },
  { cmd: 'back 60', desc: 'Retroceder 60 cm (rango 20–500)' },
  { cmd: 'cw 90', desc: 'Girar 90° en sentido horario' },
  { cmd: 'ccw 90', desc: 'Girar 90° en sentido antihorario' },
  { cmd: 'flip f', desc: 'Acrobacia flip hacia adelante (f/b/l/r, bat >= 50%)' },
  { cmd: 'speed 60', desc: 'Fija velocidad lineal a 60 cm/s (10–100)' },
  { cmd: 'battery?', desc: 'Consulta porcentaje de batería actual' },
  { cmd: 'sdk?', desc: 'Consulta versión del SDK del dron' },
  { cmd: 'sn?', desc: 'Consulta número de serie del Tello' },
  { cmd: 'wifi?', desc: 'Consulta relación señal/ruido (SNR) Wi-Fi' },
  { cmd: 'temp?', desc: 'Consulta temperatura de placa e IMU' },
];

export const SdkConsolePanel: React.FC<SdkConsolePanelProps> = ({
  logs,
  onExecuteCommand,
  onClearLogs,
}) => {
  const [input, setInput] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = input.trim();
    if (!clean) return;
    setInput('');
    await onExecuteCommand(clean);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Terminal */}
      <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-lg p-5 flex flex-col h-[560px]">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Terminal de Comandos Tello SDK 2.0
            </h2>
            <p className="text-xs text-slate-400">
              Envía comandos directos al simulador activo o al puerto UDP 8889 del dron.
            </p>
          </div>
          <button
            onClick={onClearLogs}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200 border border-slate-800 rounded"
          >
            <Trash2 className="w-3.5 h-3.5" /> Limpiar
          </button>
        </div>

        <div className="flex-1 overflow-y-auto bg-[#07090E] border border-slate-800 rounded-md p-3 font-mono text-xs space-y-1.5">
          {logs.length === 0 ? (
            <div className="text-slate-500 py-4">
              Bitácora vacía. Escribe un comando abajo o selecciona uno de la referencia.
            </div>
          ) : (
            logs.map((entry) => (
              <div key={entry.id} className="flex items-start gap-2 leading-relaxed">
                <span className="text-slate-500 shrink-0 tabular-nums">{entry.timestamp}</span>
                <span
                  className={`shrink-0 font-semibold w-7 ${
                    entry.direction === 'tx'
                      ? 'text-cyan-400'
                      : entry.direction === 'rx'
                      ? 'text-emerald-400'
                      : entry.direction === 'ai'
                      ? 'text-amber-400'
                      : 'text-slate-400'
                  }`}
                >
                  {entry.direction.toUpperCase()}
                </span>
                <span className="text-slate-200 break-all">{entry.message}</span>
              </div>
            ))
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Escribe un comando SDK (ej: command, takeoff, cw 90, battery?)"
            className="flex-1 bg-[#07090E] border border-slate-800 rounded-md px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" /> Enviar
          </button>
        </form>
      </div>

      {/* Reference Table */}
      <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-lg p-5 flex flex-col h-[560px]">
        <div className="border-b border-slate-800 pb-3 mb-3">
          <h3 className="font-display text-base font-semibold text-slate-100">
            Referencia Rápida SDK
          </h3>
          <p className="text-xs text-slate-400">
            Haz clic en cualquier comando para ejecutarlo inmediatamente.
          </p>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80">
          {SDK_COMMANDS.map((item) => (
            <button
              key={item.cmd}
              onClick={() => onExecuteCommand(item.cmd)}
              className="w-full text-left py-2.5 px-2 hover:bg-[#0B0E17] transition-colors flex items-center justify-between gap-3"
            >
              <span className="font-mono text-xs font-semibold text-cyan-300 shrink-0">
                {item.cmd}
              </span>
              <span className="text-xs text-slate-400 text-right">{item.desc}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
