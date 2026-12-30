import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type {
  AiVisionAnalysis,
  BridgeStatus,
  CinematicShotMode,
  DetectedFace,
  LinkMode,
  TelloTelemetry,
} from '../types/tello';
import { renderSimWorldFrame, type SimWorldState } from '../utils/telloSimEngine';

export interface FpvHudHandle {
  captureFrameBase64: () => string | null;
  startRecording: (shotMode?: CinematicShotMode) => boolean;
  stopRecording: () => void;
}

interface FpvHudCanvasProps {
  linkMode: LinkMode;
  simWorldRef: React.MutableRefObject<SimWorldState>;
  telemetry: TelloTelemetry;
  bridgeStatus: BridgeStatus;
  latestTelloFrameBase64: string | null;
  aiAnalysis: AiVisionAnalysis | null;
  faceTrackingActive: boolean;
  showHud: boolean;
  outdoorMode: boolean;
  isRecording: boolean;
  recordingSeconds: number;
  cinematicMode: CinematicShotMode;
  onLocalFacesDetected: (faces: DetectedFace[]) => void;
  onSwitchMode: (mode: LinkMode) => void;
  onOpenConnectModal: () => void;
  onClipReady: (blob: Blob, shotMode: CinematicShotMode) => void;
}

export const FpvHudCanvas = forwardRef<FpvHudHandle, FpvHudCanvasProps>(
  (
    {
      linkMode,
      simWorldRef,
      telemetry,
      bridgeStatus,
      latestTelloFrameBase64,
      aiAnalysis,
      faceTrackingActive,
      showHud,
      outdoorMode,
      isRecording,
      recordingSeconds,
      cinematicMode,
      onLocalFacesDetected,
      onSwitchMode,
      onOpenConnectModal,
      onClipReady,
    },
    ref
  ) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const cleanCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const telloImgRef = useRef<HTMLImageElement | null>(null);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const activeShotModeRef = useRef<CinematicShotMode>('none');

    const [mouseProbe, setMouseProbe] = useState<{ x: number; y: number } | null>(null);

    const stateRef = useRef({
      linkMode,
      telemetry,
      bridgeStatus,
      aiAnalysis,
      faceTrackingActive,
      showHud,
      outdoorMode,
      isRecording,
      recordingSeconds,
      cinematicMode,
      onLocalFacesDetected,
    });
    stateRef.current = {
      linkMode,
      telemetry,
      bridgeStatus,
      aiAnalysis,
      faceTrackingActive,
      showHud,
      outdoorMode,
      isRecording,
      recordingSeconds,
      cinematicMode,
      onLocalFacesDetected,
    };

    useImperativeHandle(ref, () => ({
      captureFrameBase64: () => {
        const clean = cleanCanvasRef.current;
        if (!clean) return null;
        return clean.toDataURL('image/jpeg', 0.84);
      },
      startRecording: (shotMode: CinematicShotMode = 'none') => {
        const clean = cleanCanvasRef.current;
        if (!clean || typeof MediaRecorder === 'undefined') return false;
        if (recorderRef.current && recorderRef.current.state === 'recording') return true;

        try {
          const stream = clean.captureStream(30);
          const candidates = [
            'video/mp4;codecs=avc1.42E01E',
            'video/mp4',
            'video/webm;codecs=vp9',
            'video/webm;codecs=vp8',
            'video/webm',
          ];
          const mimeType =
            candidates.find((t) => MediaRecorder.isTypeSupported(t)) || 'video/webm';
          const recorder = new MediaRecorder(stream, { mimeType });
          chunksRef.current = [];
          activeShotModeRef.current = shotMode;

          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              chunksRef.current.push(ev.data);
            }
          };
          recorder.onstop = () => {
            if (chunksRef.current.length > 0) {
              const blob = new Blob(chunksRef.current, { type: mimeType });
              onClipReady(blob, activeShotModeRef.current);
            }
            chunksRef.current = [];
          };
          recorder.start(250);
          recorderRef.current = recorder;
          return true;
        } catch {
          return false;
        }
      },
      stopRecording: () => {
        if (recorderRef.current && recorderRef.current.state === 'recording') {
          recorderRef.current.stop();
        }
      },
    }));

    // Update Tello JPEG frame image object when new frame arrives
    useEffect(() => {
      if (!latestTelloFrameBase64) return;
      if (!telloImgRef.current) {
        telloImgRef.current = new Image();
      }
      telloImgRef.current.src = `data:image/jpeg;base64,${latestTelloFrameBase64}`;
    }, [latestTelloFrameBase64]);

    // Main render loop (runs smoothly without restarting on telemetry ticks)
    useEffect(() => {
      let rafId = 0;
      const width = 960;
      const height = 540;

      if (!cleanCanvasRef.current) {
        cleanCanvasRef.current = document.createElement('canvas');
        cleanCanvasRef.current.width = width;
        cleanCanvasRef.current.height = height;
      }

      let lastFaceNotify = 0;

      const render = () => {
        const canvas = canvasRef.current;
        const cleanCanvas = cleanCanvasRef.current;
        const s = stateRef.current;
        if (canvas && cleanCanvas) {
          const ctx = canvas.getContext('2d');
          const cleanCtx = cleanCanvas.getContext('2d');
          if (ctx && cleanCtx) {
            let activeFaces: DetectedFace[] = [];

            // 1. Draw raw drone camera source onto cleanCanvas (for clean recording + Gemini Vision)
            cleanCtx.fillStyle = '#07090E';
            cleanCtx.fillRect(0, 0, width, height);

            if (s.linkMode === 'simulator') {
              activeFaces = renderSimWorldFrame(cleanCtx, simWorldRef.current, width, height);
            } else if (s.linkMode === 'tello-udp') {
              const img = telloImgRef.current;
              if (img && img.complete && img.naturalWidth > 0 && s.bridgeStatus.udpVideoActive) {
                cleanCtx.drawImage(img, 0, 0, width, height);
              } else {
                cleanCtx.fillStyle = '#0B0E17';
                cleanCtx.fillRect(0, 0, width, height);
                cleanCtx.strokeStyle = 'rgba(30, 41, 59, 0.8)';
                cleanCtx.lineWidth = 1;
                for (let x = 0; x < width; x += 48) {
                  cleanCtx.beginPath();
                  cleanCtx.moveTo(x, 0);
                  cleanCtx.lineTo(x, height);
                  cleanCtx.stroke();
                }
                for (let y = 0; y < height; y += 48) {
                  cleanCtx.beginPath();
                  cleanCtx.moveTo(0, y);
                  cleanCtx.lineTo(width, y);
                  cleanCtx.stroke();
                }
              }
              activeFaces = s.aiAnalysis?.faces ?? [];
            }

            // Merge Gemini AI faces if simulator/local didn't report
            if (activeFaces.length === 0 && s.aiAnalysis && Date.now() - s.aiAnalysis.timestamp < 5000) {
              activeFaces = s.aiAnalysis.faces;
            }

            const now = Date.now();
            if (now - lastFaceNotify > 110) {
              lastFaceNotify = now;
              s.onLocalFacesDetected(activeFaces);
            }

            // 2. Copy clean camera frame to visible canvas
            ctx.drawImage(cleanCanvas, 0, 0);

            // 3. Draw Face Recognition & Obstacle Bounding Boxes
            if (s.faceTrackingActive || (s.aiAnalysis && Date.now() - s.aiAnalysis.timestamp < 5000)) {
              for (const face of activeFaces) {
                const x1 = (face.box.xmin / 1000) * width;
                const y1 = (face.box.ymin / 1000) * height;
                const x2 = (face.box.xmax / 1000) * width;
                const y2 = (face.box.ymax / 1000) * height;
                const bw = x2 - x1;
                const corner = Math.min(18, Math.max(8, bw * 0.22));

                ctx.strokeStyle = '#06B6D4';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(x1, y1 + corner); ctx.lineTo(x1, y1); ctx.lineTo(x1 + corner, y1);
                ctx.moveTo(x2 - corner, y1); ctx.lineTo(x2, y1); ctx.lineTo(x2, y1 + corner);
                ctx.moveTo(x2, y2 - corner); ctx.lineTo(x2, y2); ctx.lineTo(x2 - corner, y2);
                ctx.moveTo(x1 + corner, y2); ctx.lineTo(x1, y2); ctx.lineTo(x1, y2 - corner);
                ctx.stroke();

                const cx = (x1 + x2) / 2;
                const cy = (y1 + y2) / 2;
                ctx.strokeStyle = 'rgba(6, 182, 212, 0.55)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(cx - 6, cy); ctx.lineTo(cx + 6, cy);
                ctx.moveTo(cx, cy - 6); ctx.lineTo(cx, cy + 6);
                ctx.stroke();

                const label = `${face.label} · ${face.estimatedDistanceCm}cm (${Math.round(face.confidence * 100)}%)`;
                ctx.font = '600 11px "JetBrains Mono", monospace';
                const textW = ctx.measureText(label).width;
                ctx.fillStyle = 'rgba(7, 9, 14, 0.85)';
                ctx.fillRect(x1, Math.max(4, y1 - 20), textW + 10, 17);
                ctx.fillStyle = '#22D3EE';
                ctx.fillText(label, x1 + 5, Math.max(16, y1 - 8));
              }

              if (s.aiAnalysis && Date.now() - s.aiAnalysis.timestamp < 5000) {
                for (const obs of s.aiAnalysis.obstacles) {
                  const x1 = (obs.box.xmin / 1000) * width;
                  const y1 = (obs.box.ymin / 1000) * height;
                  const x2 = (obs.box.xmax / 1000) * width;
                  const y2 = (obs.box.ymax / 1000) * height;
                  ctx.strokeStyle = obs.severity === 'high' ? '#EF4444' : '#F59E0B';
                  ctx.setLineDash([5, 4]);
                  ctx.lineWidth = 1.5;
                  ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
                  ctx.setLineDash([]);

                  ctx.font = '500 10px "JetBrains Mono", monospace';
                  ctx.fillStyle = obs.severity === 'high' ? '#FCA5A5' : '#FCD34D';
                  ctx.fillText(`OBSTÁCULO: ${obs.label}`, x1 + 4, Math.min(height - 8, y2 - 6));
                }
              }
            }

            // 4. Aerospace HUD Overlay (never baked into the recorded clean video!)
            if (s.showHud) {
              drawAerospaceHud(
                ctx,
                width,
                height,
                s.telemetry,
                s.linkMode,
                s.bridgeStatus,
                s.isRecording,
                s.recordingSeconds,
                s.cinematicMode,
                s.outdoorMode
              );
            }
          }
        }
        rafId = requestAnimationFrame(render);
      };

      rafId = requestAnimationFrame(render);
      return () => cancelAnimationFrame(rafId);
    }, [simWorldRef]);

    return (
      <div className="relative w-full h-full bg-[#07090E] border border-slate-800 rounded-lg overflow-hidden select-none">
        <canvas
          ref={canvasRef}
          width={960}
          height={540}
          className="w-full h-full object-contain cursor-crosshair block"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const nx = Math.round(((e.clientX - rect.left) / rect.width) * 1000);
            const ny = Math.round(((e.clientY - rect.top) / rect.height) * 1000);
            setMouseProbe({ x: nx, y: ny });
          }}
          onMouseLeave={() => setMouseProbe(null)}
        />

        {mouseProbe && (
          <div className="pointer-events-none absolute bottom-3 left-3 bg-[#07090E]/85 border border-slate-800 px-2.5 py-1 rounded text-[11px] font-mono tabular-nums text-slate-300">
            PROBE X:{mouseProbe.x} Y:{mouseProbe.y}
          </div>
        )}

        {/* Tello UDP diagnostic standby overlay */}
        {linkMode === 'tello-udp' && !bridgeStatus.udpVideoActive && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
            <div className="pointer-events-auto max-w-lg bg-[#0B0E17]/95 border border-slate-800 rounded-lg p-5">
              <div className="text-xs font-mono text-cyan-400 mb-1">
                CÁMARA DEL DRON · UDP :11111 EN ESPERA DE H.264
              </div>
              <h3 className="text-base font-semibold text-slate-100 mb-2">
                Conecta tu DJI Tello para recibir su cámara en vivo
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed mb-4">
                Enciende tu dron Tello, conecta tu celular al Wi-Fi{' '}
                <span className="font-mono text-slate-200">TELLO-XXXXXX</span> y presiona{' '}
                <strong className="text-slate-200">Vincular Tello</strong> arriba para iniciar el
                puente Termux y enviar <span className="font-mono text-cyan-300">command</span> y{' '}
                <span className="font-mono text-cyan-300">streamon</span>.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  onClick={onOpenConnectModal}
                  className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 transition-colors"
                >
                  Configurar Enlace Tello
                </button>
                <button
                  onClick={() => onSwitchMode('simulator')}
                  className="px-4 py-2 text-xs font-medium bg-[#111827] border border-slate-700 text-slate-200 rounded-md hover:border-slate-500 transition-colors"
                >
                  Volver a Simulador 3D
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);

FpvHudCanvas.displayName = 'FpvHudCanvas';

function drawAerospaceHud(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  telemetry: TelloTelemetry,
  linkMode: LinkMode,
  bridgeStatus: BridgeStatus,
  isRecording: boolean,
  recordingSeconds: number,
  cinematicMode: CinematicShotMode,
  outdoorMode: boolean
) {
  ctx.save();
  const cx = w / 2;
  const cy = h / 2;

  // Rule-of-thirds composition guides when recording or in cinematic shot mode
  if (isRecording || cinematicMode !== 'none') {
    ctx.strokeStyle = outdoorMode ? 'rgba(255, 255, 255, 0.28)' : 'rgba(226, 232, 240, 0.14)';
    ctx.lineWidth = outdoorMode ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(w / 3, 0); ctx.lineTo(w / 3, h);
    ctx.moveTo((2 * w) / 3, 0); ctx.lineTo((2 * w) / 3, h);
    ctx.moveTo(0, h / 3); ctx.lineTo(w, h / 3);
    ctx.moveTo(0, (2 * h) / 3); ctx.lineTo(w, (2 * h) / 3);
    ctx.stroke();
  }

  // Center artificial horizon ladder
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((-telemetry.roll * Math.PI) / 180);
  const pitchPx = telemetry.pitch * 3.5;

  ctx.strokeStyle = outdoorMode ? 'rgba(34, 211, 238, 0.92)' : 'rgba(6, 182, 212, 0.55)';
  ctx.lineWidth = outdoorMode ? 2.5 : 1.5;
  ctx.beginPath();
  ctx.moveTo(-90, pitchPx);
  ctx.lineTo(-28, pitchPx);
  ctx.moveTo(28, pitchPx);
  ctx.lineTo(90, pitchPx);
  ctx.stroke();

  for (const deg of [-20, -10, 10, 20]) {
    const y = pitchPx - deg * 3.5;
    ctx.beginPath();
    ctx.moveTo(-42, y);
    ctx.lineTo(-18, y);
    ctx.moveTo(18, y);
    ctx.lineTo(42, y);
    ctx.stroke();
  }
  ctx.restore();

  // Fixed center aircraft reticle
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - 14, cy);
  ctx.lineTo(cx - 5, cy);
  ctx.lineTo(cx, cy + 5);
  ctx.lineTo(cx + 5, cy);
  ctx.lineTo(cx + 14, cy);
  ctx.stroke();

  // Top Compass Tape
  const yawNorm = ((telemetry.yaw % 360) + 360) % 360;
  ctx.fillStyle = 'rgba(7, 9, 14, 0.65)';
  ctx.fillRect(cx - 120, 10, 240, 24);
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.9)';
  ctx.strokeRect(cx - 120, 10, 240, 24);

  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.fillStyle = '#E2E8F0';
  ctx.textAlign = 'center';
  ctx.fillText(`HDG ${String(Math.round(yawNorm)).padStart(3, '0')}°`, cx, 26);

  // Right Altitude / ToF Vertical Indicator
  ctx.fillStyle = 'rgba(7, 9, 14, 0.65)';
  ctx.fillRect(w - 108, cy - 68, 96, 136);
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.9)';
  ctx.strokeRect(w - 108, cy - 68, 96, 136);

  ctx.textAlign = 'left';
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText('ALTITUD', w - 98, cy - 48);
  ctx.font = '700 16px "JetBrains Mono", monospace';
  ctx.fillStyle = '#22D3EE';
  ctx.fillText(`${telemetry.h} cm`, w - 98, cy - 28);

  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText('SENSOR ToF', w - 98, cy + 4);
  ctx.font = '700 16px "JetBrains Mono", monospace';
  ctx.fillStyle = telemetry.tof < 35 ? '#F59E0B' : '#E2E8F0';
  ctx.fillText(`${telemetry.tof} cm`, w - 98, cy + 24);

  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(`PITCH ${telemetry.pitch}°`, w - 98, cy + 50);

  // Top-left camera source + REC indicator
  ctx.fillStyle = 'rgba(7, 9, 14, 0.78)';
  ctx.fillRect(12, 10, 240, 24);
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.fillStyle = '#22D3EE';
  const modeLabel =
    linkMode === 'simulator'
      ? 'CÁMARA SIMULADOR 3D'
      : bridgeStatus.udpVideoActive
      ? 'CÁMARA TELLO H.264'
      : 'TELLO UDP STANDBY';
  ctx.fillText(modeLabel, 20, 26);

  if (isRecording) {
    const mins = String(Math.floor(recordingSeconds / 60)).padStart(2, '0');
    const secs = String(recordingSeconds % 60).padStart(2, '0');
    ctx.fillStyle = 'rgba(127, 29, 29, 0.88)';
    ctx.fillRect(w - 118, 10, 106, 24);
    ctx.fillStyle = '#FCA5A5';
    ctx.fillText(`● REC ${mins}:${secs}`, w - 110, 26);
  }

  ctx.restore();
}
