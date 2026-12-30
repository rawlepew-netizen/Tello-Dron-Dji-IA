import React, { useState } from 'react';
import {
  Play,
  Pause,
  Eye,
  Compass,
  ShieldAlert,
  ListChecks,
  Sparkles,
  Video,
  Smartphone,
  Trash2,
  Sun,
} from 'lucide-react';
import type {
  AiVisionAnalysis,
  CinematicShotMode,
  MissionStep,
  RecordedClip,
} from '../types/tello';
import { apiUrl, hasConfiguredRemoteApi } from '../utils/apiConfig';

interface AiPilotPanelProps {
  aiAutopilotActive: boolean;
  onToggleAutopilot: () => void;
  aiIntervalMs: number;
  onChangeInterval: (ms: number) => void;
  missionGoal: string;
  onChangeMissionGoal: (goal: string) => void;
  cinematicMode: CinematicShotMode;
  onSelectCinematicShot: (mode: CinematicShotMode) => void;
  outdoorMode: boolean;
  onToggleOutdoorMode: () => void;
  panoramaBusy: boolean;
  onCapturePanorama360: () => void;
  recordedClips: RecordedClip[];
  onSaveClipToPhone: (clip: RecordedClip) => void;
  onDeleteClip: (id: string) => void;
  aiAnalysis: AiVisionAnalysis | null;
  aiBusy: boolean;
  aiError: string | null;
  onRunSingleFrameAnalysis: () => void;
  onExecuteSdkCommand: (cmd: string) => Promise<void>;
}

const SHOT_MODES: Array<{
  id: CinematicShotMode;
  title: string;
  desc: string;
}> = [
  {
    id: 'none',
    title: 'Libre / Evasión',
    desc: 'Navegación autónoma evasiva sin maniobra cinematográfica.',
  },
  {
    id: 'tracking',
    title: 'Seguimiento Sujeto',
    desc: 'Sigue al rostro detectado manteniendo distancia y encuadre estable.',
  },
  {
    id: 'orbit',
    title: 'Órbita 360°',
    desc: 'Rodea al sujeto grabando automáticamente mientras lo mantiene centrado.',
  },
  {
    id: 'dronie',
    title: 'Dronie Auto',
    desc: 'Retrocede y asciende suavemente grabando al operador al aire libre.',
  },
  {
    id: 'crane',
    title: 'Grúa Vertical',
    desc: 'Elevación vertical controlada manteniendo el plano encuadrado.',
  },
  {
    id: 'helix',
    title: 'Espiral Exterior',
    desc: 'Órbita ascendente en espiral para revelar paisajes abiertos.',
  },
  {
    id: 'boomerang',
    title: 'Bumerán Auto',
    desc: 'Sale en diagonal grabando y regresa al punto de origen.',
  },
];

export const AiPilotPanel: React.FC<AiPilotPanelProps> = ({
  aiAutopilotActive,
  onToggleAutopilot,
  aiIntervalMs,
  onChangeInterval,
  missionGoal,
  onChangeMissionGoal,
  cinematicMode,
  onSelectCinematicShot,
  outdoorMode,
  onToggleOutdoorMode,
  panoramaBusy,
  onCapturePanorama360,
  recordedClips,
  onSaveClipToPhone,
  onDeleteClip,
  aiAnalysis,
  aiBusy,
  aiError,
  onRunSingleFrameAnalysis,
  onExecuteSdkCommand,
}) => {
  const [planObjective, setPlanObjective] = useState(
    'Despegar al aire libre, localizar al operador con la cámara del dron, hacer órbita cinematográfica grabando y aterrizar.'
  );
  const [missionSteps, setMissionSteps] = useState<MissionStep[]>([]);
  const [missionTitle, setMissionTitle] = useState<string>('');
  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [runningMission, setRunningMission] = useState(false);

  const handleGeneratePlan = async () => {
    setPlanLoading(true);
    setPlanError(null);
    try {
      if (!hasConfiguredRemoteApi()) {
        throw new Error(
          'Para generar misiones con Gemini en la APK, agrega la URL de tu propio servidor en Vincular Tello → APK Nativa. Las tomas automáticas y el control funcionan sin servidor.'
        );
      }
      const resp = await fetch(apiUrl('/api/ai/mission-plan'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ objective: planObjective }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Error generando plan');
      setMissionTitle(data.title || 'Plan de Vuelo IA');
      setMissionSteps(
        (data.steps || []).map((s: Omit<MissionStep, 'id' | 'status'>, idx: number) => ({
          ...s,
          id: `step-${idx}-${Date.now()}`,
          status: 'pending',
        }))
      );
    } catch (err: unknown) {
      setPlanError(err instanceof Error ? err.message : 'No se pudo generar el plan.');
    } finally {
      setPlanLoading(false);
    }
  };

  const handleRunMission = async () => {
    if (missionSteps.length === 0 || runningMission) return;
    setRunningMission(true);
    for (let i = 0; i < missionSteps.length; i++) {
      const step = missionSteps[i];
      setMissionSteps((prev) =>
        prev.map((s, idx) => (idx === i ? { ...s, status: 'running' } : s))
      );
      await onExecuteSdkCommand(step.command);
      if (step.aiCheck) {
        onRunSingleFrameAnalysis();
      }
      await new Promise((r) => setTimeout(r, Math.max(600, Math.min(step.waitMs || 1500, 4000))));
      setMissionSteps((prev) =>
        prev.map((s, idx) => (idx === i ? { ...s, status: 'done' } : s))
      );
    }
    setRunningMission(false);
  };

  return (
    <div className="space-y-6">
      {/* Automatic Cinematic & Outdoor Shot Modes */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Tomas Automáticas y Vuelo al Aire Libre
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              El agente IA controla el dron mediante la cámara en tiempo real, evita obstáculos y graba tomas o panorámicas 360°.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={onToggleOutdoorMode}
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                outdoorMode
                  ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                  : 'bg-[#0B0E17] border-slate-700 text-slate-300 hover:border-slate-500'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              {outdoorMode ? 'Modo Exterior / Viento ON' : 'Modo Exterior / Viento'}
            </button>
            <button
              onClick={onCapturePanorama360}
              disabled={panoramaBusy}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Video className="w-3.5 h-3.5" />
              {panoramaBusy ? 'Capturando 360°...' : 'Panorámica 360° Auto'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
          {SHOT_MODES.map((m) => {
            const active = cinematicMode === m.id;
            return (
              <button
                key={m.id}
                onClick={() => onSelectCinematicShot(m.id)}
                className={`min-h-[44px] text-left p-3 rounded-md border transition-colors ${
                  active
                    ? 'bg-cyan-500/15 border-cyan-500/60 text-slate-100'
                    : 'bg-[#0B0E17] border-slate-800 hover:border-slate-600 text-slate-300'
                }`}
              >
                <div className="text-xs font-semibold text-cyan-300">{m.title}</div>
                <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">{m.desc}</p>
              </button>
            );
          })}
        </div>

        {outdoorMode && (
          <div className="bg-[#0B0E17] border border-amber-500/30 rounded-md p-3 text-xs text-amber-200/90 flex flex-wrap items-center justify-between gap-2">
            <span>
              Protección Exterior Activa: velocidad fija a 85 cm/s para compensar brisa · aviso de altura máxima VPS (850 cm) · alerta temprana de retorno con 22% batería.
            </span>
          </div>
        )}

        {recordedClips.length > 0 && (
          <div className="pt-3 border-t border-slate-800">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-medium text-slate-300">
                Tomas y Panorámicas en el Celular ({recordedClips.length})
              </span>
              <span className="text-[11px] text-slate-400">
                Guardadas localmente en este dispositivo
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {recordedClips.map((clip) => (
                <div
                  key={clip.id}
                  className="bg-[#07090E] border border-slate-800 rounded-md overflow-hidden flex flex-col"
                >
                  {clip.kind === 'panorama' ? (
                    <img
                      src={clip.url}
                      alt={clip.filename}
                      className="w-full h-36 object-cover bg-black border-b border-slate-800"
                    />
                  ) : (
                    <video
                      src={clip.url}
                      controls
                      playsInline
                      muted
                      preload="metadata"
                      className="w-full h-36 object-cover bg-black border-b border-slate-800"
                    />
                  )}
                  <div className="p-3 flex flex-col gap-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-mono text-slate-200 truncate">{clip.filename}</div>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                        {clip.kind === 'panorama'
                          ? 'Panorámica 360°'
                          : `Modo: ${clip.mode} · ${clip.durationSec}s`}{' '}
                        · {clip.createdAt}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => onSaveClipToPhone(clip)}
                        className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 transition-colors"
                      >
                        <Smartphone className="w-3.5 h-3.5" /> Guardar en Cel
                      </button>
                      <button
                        onClick={() => onDeleteClip(clip.id)}
                        aria-label={`Eliminar ${clip.filename}`}
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-2.5 py-1.5 text-xs bg-[#111827] border border-slate-700 text-slate-300 hover:border-rose-500/60 hover:text-rose-300 rounded transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-5">
          <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-100">
                Copiloto de Visión Autónoma
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Analiza la cámara del dron en tiempo real con Gemini y ejecuta maniobras SDK seguras.
              </p>
            </div>
            <button
              onClick={onToggleAutopilot}
              className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                aiAutopilotActive
                  ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                  : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
              }`}
            >
              {aiAutopilotActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {aiAutopilotActive ? 'Pausar Piloto IA' : 'Activar Piloto IA'}
            </button>
          </div>

          <div className="space-y-3">
            <label className="block text-xs font-medium text-slate-300">
              Directiva del agente IA
            </label>
            <textarea
              rows={2}
              value={missionGoal}
              onChange={(e) => onChangeMissionGoal(e.target.value)}
              className="w-full bg-[#07090E] border border-slate-800 rounded-md px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500"
              placeholder="Describe qué debe buscar, encuadrar o evitar el dron..."
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-4">
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-400">Frecuencia de inferencia:</span>
              <div className="flex items-center gap-1 p-1 bg-[#07090E] border border-slate-800 rounded-md">
                {[1800, 2800, 4500].map((ms) => (
                  <button
                    key={ms}
                    onClick={() => onChangeInterval(ms)}
                    className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded transition-colors whitespace-nowrap shrink-0 ${
                      aiIntervalMs === ms
                        ? 'bg-cyan-500/20 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {(ms / 1000).toFixed(1)}s
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={onRunSingleFrameAnalysis}
              disabled={aiBusy}
              className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#0B0E17] border border-slate-700 hover:border-cyan-500/50 text-slate-200 rounded-md disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Eye className="w-3.5 h-3.5 text-cyan-400" />
              {aiBusy ? 'Analizando fotograma...' : 'Analizar 1 Fotograma'}
            </button>
          </div>

          {aiError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/70 rounded-md text-xs text-rose-200">
              {aiError}
            </div>
          )}

          <div className="bg-[#07090E] border border-slate-800 rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-cyan-400" />
                Última Percepción Visual IA
              </span>
              {aiAnalysis ? (
                <span className="font-mono tabular-nums text-slate-400">
                  Latencia {aiAnalysis.latencyMs} ms · {new Date(aiAnalysis.timestamp).toLocaleTimeString()}
                </span>
              ) : (
                <span className="text-slate-500">Sin análisis aún</span>
              )}
            </div>

            {aiAnalysis ? (
              <>
                <p className="text-sm text-slate-200 leading-relaxed">{aiAnalysis.sceneSummary}</p>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="bg-[#0B0E17] border border-slate-800/80 rounded p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-400">
                      Comando Decidido
                    </div>
                    <div className="text-base font-mono font-semibold text-cyan-300 mt-1">
                      {aiAnalysis.navigationDecision.sdkCommand}
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      {aiAnalysis.navigationDecision.reason}
                    </div>
                  </div>

                  <div className="bg-[#0B0E17] border border-slate-800/80 rounded p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-400">
                      Detecciones Activas
                    </div>
                    <div className="text-sm font-mono tabular-nums text-slate-200 mt-1">
                      Rostros: {aiAnalysis.faces.length} · Obstáculos: {aiAnalysis.obstacles.length}
                    </div>
                    {aiAnalysis.navigationDecision.safetyHold ? (
                      <div className="mt-1.5 flex items-center gap-1 text-xs text-amber-400">
                        <ShieldAlert className="w-3.5 h-3.5" /> Retención de seguridad activa
                      </div>
                    ) : (
                      <div className="mt-1.5 text-xs text-emerald-400">
                        ● Corredor de vuelo despejado
                      </div>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500">
                Pulsa «Analizar 1 Fotograma» o «Activar Piloto IA» para inspeccionar el flujo de la cámara del dron.
              </p>
            )}
          </div>
        </div>

        <div className="lg:col-span-6 bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-5">
          <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-100">
                Planificador de Misiones SDK
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Convierte instrucciones en español a secuencias de comandos DJI Tello SDK 2.0.
              </p>
            </div>
            <ListChecks className="w-5 h-5 text-cyan-400 shrink-0" />
          </div>

          <div className="space-y-3">
            <label className="block text-xs font-medium text-slate-300">
              Describe la misión de vuelo
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={planObjective}
                onChange={(e) => setPlanObjective(e.target.value)}
                className="flex-1 bg-[#07090E] border border-slate-800 rounded-md px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500"
                placeholder="Ej: Despegar a 120 cm, girar 90 grados, buscar rostro y aterrizar"
              />
              <button
                onClick={handleGeneratePlan}
                disabled={planLoading}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {planLoading ? 'Generando...' : 'Generar Plan'}
              </button>
            </div>
          </div>

          {planError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/70 rounded-md text-xs text-rose-200">
              {planError}
            </div>
          )}

          <div className="bg-[#07090E] border border-slate-800 rounded-md p-4 min-h-[260px] flex flex-col justify-between">
            {missionSteps.length === 0 ? (
              <div className="my-auto text-center py-8">
                <p className="text-sm text-slate-400">No hay pasos cargados en la cola de misión.</p>
                <p className="text-xs text-slate-500 mt-1">
                  Genera un plan automático para revisar los comandos antes de despegar.
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
                    <span className="text-xs font-semibold text-slate-200">{missionTitle}</span>
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {missionSteps.length} pasos
                    </span>
                  </div>
                  <div className="divide-y divide-slate-800/70">
                    {missionSteps.map((step, index) => (
                      <div
                        key={step.id}
                        className="py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="font-mono tabular-nums text-slate-500 w-5">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <span className="font-mono font-semibold text-cyan-300 shrink-0">
                            {step.command}
                          </span>
                          <span className="text-slate-300 truncate">{step.description}</span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
                          {step.aiCheck && <span className="text-amber-400">IA Check</span>}
                          <span
                            className={
                              step.status === 'done'
                                ? 'text-emerald-400'
                                : step.status === 'running'
                                ? 'text-cyan-400'
                                : 'text-slate-500'
                            }
                          >
                            {step.status === 'done'
                              ? 'Listo'
                              : step.status === 'running'
                              ? 'Ejecutando'
                              : `${step.waitMs}ms`}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-4 mt-3 border-t border-slate-800 flex items-center justify-between">
                  <button
                    onClick={() => setMissionSteps([])}
                    disabled={runningMission}
                    className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
                  >
                    Limpiar cola
                  </button>
                  <button
                    onClick={handleRunMission}
                    disabled={runningMission}
                    className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-emerald-500 text-slate-950 rounded-md hover:bg-emerald-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {runningMission ? 'Ejecutando Misión...' : 'Ejecutar Secuencia'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
