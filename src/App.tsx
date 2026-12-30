import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ArrowDown,
  OctagonAlert,
  RotateCw,
  ScanFace,
  Bot,
  Eye,
  Compass,
  Video,
  Square,
  Smartphone,
  Wifi,
  Sun,
  Camera,
  Cpu,
  Terminal,
  Navigation,
} from 'lucide-react';
import type {
  AiVisionAnalysis,
  BridgeStatus,
  CinematicShotMode,
  DetectedFace,
  LinkMode,
  RcVector,
  RecordedClip,
  SdkLogEntry,
  TelemetryPoint,
  TelloTelemetry,
} from './types/tello';
import {
  applySimSdkCommand,
  createInitialSimWorld,
  simWorldToTelemetry,
  stepSimWorld,
  type SimWorldState,
} from './utils/telloSimEngine';
import { FpvHudCanvas, type FpvHudHandle } from './components/FpvHudCanvas';
import { VirtualJoysticks } from './components/VirtualJoysticks';
import { TelemetryCharts } from './components/TelemetryCharts';
import { AiPilotPanel } from './components/AiPilotPanel';
import { FirmwareBridgePanel } from './components/FirmwareBridgePanel';
import { SdkConsolePanel } from './components/SdkConsolePanel';
import { TelloConnectModal, type PhysicalTransport } from './components/TelloConnectModal';
import {
  deleteClipFromPhoneStorage,
  loadClipsFromPhoneStorage,
  saveClipToPhoneStorage,
  shareOrSaveToPhoneGallery,
} from './utils/mediaStorage';
import { apiUrl, hasConfiguredRemoteApi } from './utils/apiConfig';
import {
  TelloNativeUdp,
  isNativeAndroid,
  parseNativeTelloState,
} from './utils/telloNative';

type ActiveTab = 'cockpit' | 'ai' | 'firmware' | 'console';

const INITIAL_TELEMETRY: TelloTelemetry = {
  mid: -1,
  x: 0,
  y: 0,
  z: 0,
  pitch: 0,
  roll: 0,
  yaw: 0,
  vgx: 0,
  vgy: 0,
  vgz: 0,
  templ: 36,
  temph: 39,
  tof: 100,
  h: 0,
  bat: 94,
  baro: 1013.2,
  time: 0,
  agx: 0,
  agy: 0,
  agz: -1000,
  wifiSnr: 92,
  speedSetting: 50,
  isFlying: false,
  connected: true,
  lastUpdated: Date.now(),
};

const INITIAL_BRIDGE: BridgeStatus = {
  udpCommandReady: false,
  udpStateActive: false,
  udpVideoActive: false,
  externalRelayConnected: false,
  ffmpegAvailable: false,
  telloIp: '192.168.10.1',
  lastCommandResponse: null,
};

function formatClock() {
  return new Date().toLocaleTimeString('es-ES', { hour12: false });
}

async function stitchPanoramaFrames(frames: string[]): Promise<string> {
  const imgs = await Promise.all(
    frames.map(
      (src) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = src;
        })
    )
  );
  const sliceW = 480;
  const sliceH = 360;
  const overlap = 40;
  const outW = sliceW * imgs.length - overlap * (imgs.length - 1);
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = sliceH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return frames[0];

  imgs.forEach((img, idx) => {
    const x = idx * (sliceW - overlap);
    ctx.drawImage(img, 0, 0, img.width, img.height, x, 0, sliceW, sliceH);
  });
  return canvas.toDataURL('image/png');
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('cockpit');
  const [linkMode, setLinkMode] = useState<LinkMode>('simulator');
  const [telemetry, setTelemetry] = useState<TelloTelemetry>(INITIAL_TELEMETRY);
  const [telemetryHistory, setTelemetryHistory] = useState<TelemetryPoint[]>([]);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>(INITIAL_BRIDGE);
  const [latestTelloFrameBase64, setLatestTelloFrameBase64] = useState<string | null>(null);

  // Physical connection wizard state
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [physicalTransport, setPhysicalTransport] = useState<PhysicalTransport>(() =>
    isNativeAndroid() ? 'native-android' : 'local-ws'
  );
  const [localWsUrl, setLocalWsUrl] = useState('ws://127.0.0.1:8765');
  const [telloIp, setTelloIp] = useState('192.168.10.1');
  const [localWsConnected, setLocalWsConnected] = useState(false);
  const [nativeConnected, setNativeConnected] = useState(false);

  const [showHud, setShowHud] = useState(true);
  const [outdoorMode, setOutdoorMode] = useState(false);
  const [faceTrackingActive, setFaceTrackingActive] = useState(true);
  const [detectedFaces, setDetectedFaces] = useState<DetectedFace[]>([]);

  // Drone Video Recording, Panorama & Automatic Cinematic Shots
  const [cinematicMode, setCinematicMode] = useState<CinematicShotMode>('none');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [panoramaBusy, setPanoramaBusy] = useState(false);
  const [recordedClips, setRecordedClips] = useState<RecordedClip[]>([]);
  const recStartRef = useRef<number>(0);
  const shotPhaseStartRef = useRef<number>(0);

  // Gemini AI Autonomous Pilot state
  const [aiAutopilotActive, setAiAutopilotActive] = useState(false);
  const [aiIntervalMs, setAiIntervalMs] = useState(2500);
  const [missionGoal, setMissionGoal] = useState(
    'Patrullar al aire libre, localizar rostros humanos y mantenerse a 180 cm de frente.'
  );
  const [aiAnalysis, setAiAnalysis] = useState<AiVisionAnalysis | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const recentAiActionsRef = useRef<string[]>([]);

  const [logs, setLogs] = useState<SdkLogEntry[]>([
    {
      id: 'init-1',
      timestamp: formatClock(),
      direction: 'sys',
      message: 'Estación TelloAero lista. Modo móvil y tomas al aire libre activados.',
    },
  ]);

  const simWorldRef = useRef<SimWorldState>(createInitialSimWorld());
  const telemetryRef = useRef<TelloTelemetry>(telemetry);
  telemetryRef.current = telemetry;
  const manualRcRef = useRef<RcVector>({ lr: 0, fb: 0, ud: 0, yaw: 0 });
  const trackingRcRef = useRef<RcVector>({ lr: 0, fb: 0, ud: 0, yaw: 0 });
  const fpvRef = useRef<FpvHudHandle>(null);

  const serverWsRef = useRef<WebSocket | null>(null);
  const localWsRef = useRef<WebSocket | null>(null);
  const pendingLocalRespRef = useRef<((resp: string) => void) | null>(null);
  const aiBusyRef = useRef(false);
  const lastFaceCountRef = useRef(0);

  const appendLog = useCallback((direction: SdkLogEntry['direction'], message: string) => {
    setLogs((prev) => [
      ...prev.slice(-140),
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: formatClock(),
        direction,
        message,
      },
    ]);
  }, []);

  // Load clips persisted in phone IndexedDB storage
  useEffect(() => {
    let cancelled = false;
    loadClipsFromPhoneStorage().then((saved) => {
      if (cancelled || saved.length === 0) return;
      setRecordedClips(saved);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Recording timer
  useEffect(() => {
    if (!isRecording) {
      setRecordingSeconds(0);
      return;
    }
    recStartRef.current = Date.now();
    const timer = setInterval(() => {
      setRecordingSeconds(Math.floor((Date.now() - recStartRef.current) / 1000));
    }, 500);
    return () => clearInterval(timer);
  }, [isRecording]);

  const handleToggleRecording = useCallback(
    (forcedShotMode?: CinematicShotMode) => {
      if (isRecording) {
        fpvRef.current?.stopRecording();
        setIsRecording(false);
        appendLog('sys', 'Grabación de cámara del dron finalizada.');
      } else {
        const started = fpvRef.current?.startRecording(forcedShotMode ?? cinematicMode);
        if (started) {
          setIsRecording(true);
          appendLog('sys', 'Grabando flujo limpio de la cámara del dron...');
        }
      }
    },
    [appendLog, cinematicMode, isRecording]
  );

  const handleClipReady = useCallback(
    (blob: Blob, shotMode: CinematicShotMode) => {
      const url = URL.createObjectURL(blob);
      const dur = Math.max(1, Math.round((Date.now() - recStartRef.current) / 1000));
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      const clip: RecordedClip = {
        id: `clip-${Date.now()}`,
        url,
        blob,
        filename: `tello_${shotMode}_${Date.now()}.${ext}`,
        durationSec: dur,
        mode: shotMode,
        createdAt: formatClock(),
        kind: 'video',
      };
      setRecordedClips((prev) => [clip, ...prev.slice(0, 19)]);
      void saveClipToPhoneStorage(
        {
          id: clip.id,
          filename: clip.filename,
          durationSec: clip.durationSec,
          mode: clip.mode,
          createdAt: clip.createdAt,
          kind: 'video',
        },
        blob
      );
      appendLog('sys', `Toma guardada en el celular (${dur}s): ${clip.filename}`);
    },
    [appendLog]
  );

  const handleSaveClipToPhone = useCallback(
    async (clip: RecordedClip) => {
      try {
        const blob: Blob = clip.blob
          ? clip.blob
          : await fetch(clip.url).then((r) => r.blob());
        const result = await shareOrSaveToPhoneGallery(
          blob,
          clip.filename,
          clip.kind || (clip.filename.endsWith('.png') ? 'panorama' : 'video')
        );
        appendLog(
          'sys',
          result === 'gallery'
            ? `Guardado directo en tu Galería Android: ${clip.filename}`
            : result === 'shared'
            ? `Compartido a galería/archivos del celular: ${clip.filename}`
            : `Descargado al almacenamiento del celular: ${clip.filename}`
        );
      } catch (err: unknown) {
        appendLog(
          'sys',
          `No se pudo exportar archivo: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    },
    [appendLog]
  );

  const handleDeleteClip = useCallback(
    async (id: string) => {
      setRecordedClips((prev) => {
        const target = prev.find((c) => c.id === id);
        if (target?.url.startsWith('blob:')) {
          URL.revokeObjectURL(target.url);
        }
        return prev.filter((c) => c.id !== id);
      });
      await deleteClipFromPhoneStorage(id);
      appendLog('sys', 'Toma eliminada del almacenamiento local.');
    },
    [appendLog]
  );

  // Native Android Capacitor UDP listeners (zero Termux, zero WebSocket)
  useEffect(() => {
    if (!isNativeAndroid()) return;
    let active = true;
    const handles: Array<{ remove: () => Promise<void> }> = [];

    (async () => {
      try {
        const h1 = await TelloNativeUdp.addListener('bridgeStatus', (status) => {
          if (active) setBridgeStatus(status);
        });
        const h2 = await TelloNativeUdp.addListener('telemetryRaw', ({ raw }) => {
          if (!active) return;
          const parsed = parseNativeTelloState(raw);
          setTelemetry((prev) => ({
            ...prev,
            ...parsed,
            connected: true,
            isFlying: (parsed.h ?? prev.h) > 5,
            lastUpdated: Date.now(),
          }));
        });
        const h3 = await TelloNativeUdp.addListener('videoFrame', ({ data }) => {
          if (active && data) setLatestTelloFrameBase64(data);
        });
        const h4 = await TelloNativeUdp.addListener('cmdResponse', ({ payload }) => {
          if (active) appendLog('rx', String(payload));
        });
        handles.push(h1, h2, h3, h4);
      } catch (err: unknown) {
        appendLog(
          'sys',
          `Advertencia plugin nativo Android: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    })();

    return () => {
      active = false;
      handles.forEach((h) => {
        void h.remove();
      });
    };
  }, [appendLog]);

  // Backend Server WebSocket (/ws/tello) for server-udp mode (web only)
  useEffect(() => {
    if (isNativeAndroid()) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/tello`;
    const ws = new WebSocket(wsUrl);
    serverWsRef.current = ws;

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (physicalTransport !== 'server-udp') return;
        if (msg.type === 'bridge_status') {
          setBridgeStatus(msg.payload);
        } else if (msg.type === 'telemetry' && linkMode === 'tello-udp') {
          setTelemetry((prev) => ({ ...prev, ...msg.payload }));
        } else if (msg.type === 'video_frame') {
          setLatestTelloFrameBase64(msg.payload);
        } else if (msg.type === 'cmd_response') {
          appendLog('rx', String(msg.payload));
        }
      } catch {
        // ignore
      }
    };

    return () => {
      ws.close();
      serverWsRef.current = null;
    };
  }, [appendLog, linkMode, physicalTransport]);

  const connectToLocalBridge = useCallback(
    (url: string, targetIp: string) => {
      setPhysicalTransport('local-ws');
      setLocalWsUrl(url);
      setTelloIp(targetIp);
      setLinkMode('tello-udp');

      if (localWsRef.current) {
        localWsRef.current.close();
        localWsRef.current = null;
      }

      try {
        const ws = new WebSocket(url);
        localWsRef.current = ws;

        ws.onopen = () => {
          setLocalWsConnected(true);
          appendLog('sys', `Puente local conectado en ${url} (Dron ${targetIp}).`);
          ws.send(JSON.stringify({ type: 'set_tello_ip', ip: targetIp }));
          ws.send(JSON.stringify({ type: 'send_command', command: 'command' }));
          ws.send(JSON.stringify({ type: 'send_command', command: 'streamon' }));
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'bridge_status') {
              setBridgeStatus(msg.payload);
            } else if (msg.type === 'telemetry') {
              setTelemetry((prev) => ({ ...prev, ...msg.payload }));
            } else if (msg.type === 'video_frame') {
              setLatestTelloFrameBase64(msg.payload);
            } else if (msg.type === 'cmd_response') {
              const resp = String(msg.payload);
              appendLog('rx', resp);
              if (pendingLocalRespRef.current) {
                const fn = pendingLocalRespRef.current;
                pendingLocalRespRef.current = null;
                fn(resp);
              }
            }
          } catch {
            // ignore
          }
        };

        ws.onerror = () => {
          setLocalWsConnected(false);
          appendLog(
            'sys',
            `No se encontró puente local en ${url}. Ejecuta "node ~/storage/downloads/tello-bridge.mjs" en Android Termux.`
          );
        };

        ws.onclose = () => {
          setLocalWsConnected(false);
        };
      } catch (err: unknown) {
        setLocalWsConnected(false);
        appendLog('sys', `Error abriendo WebSocket local: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [appendLog]
  );

  const connectToNativeAndroid = useCallback(
    async (targetIp: string): Promise<string> => {
      setPhysicalTransport('native-android');
      setTelloIp(targetIp);
      setLinkMode('tello-udp');

      const status = await TelloNativeUdp.connect({ telloIp: targetIp });
      setBridgeStatus(status);
      setNativeConnected(true);
      appendLog('sys', `UDP nativo Android abierto hacia ${targetIp}:8889 (sin Termux).`);

      const cmdRes = await TelloNativeUdp.sendCommand({ command: 'command' });
      await TelloNativeUdp.sendCommand({ command: 'streamon' });
      appendLog('rx', `Tello Nativo: ${cmdRes.response}`);
      return cmdRes.response;
    },
    [appendLog]
  );

  const connectToServerUdp = useCallback(
    async (targetIp: string): Promise<string> => {
      setPhysicalTransport('server-udp');
      setTelloIp(targetIp);
      setLinkMode('tello-udp');

      await fetch(apiUrl('/api/tello/config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telloIp: targetIp }),
      }).catch(() => {});

      const r1 = await fetch(apiUrl('/api/tello/command'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: 'command' }),
      })
        .then((r) => r.json())
        .catch(() => ({ response: 'Error de red' }));

      await fetch(apiUrl('/api/tello/command'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: 'streamon' }),
      }).catch(() => {});

      const reply = r1.response || 'sin respuesta';
      appendLog('rx', `UDP Servidor (${targetIp}): ${reply}`);
      return reply;
    },
    [appendLog]
  );

  const executeSdkCommand = useCallback(
    async (command: string): Promise<string> => {
      const clean = command.trim();
      if (!clean) return 'empty';
      appendLog('tx', clean);

      if (linkMode === 'tello-udp') {
        if (physicalTransport === 'native-android' && isNativeAndroid()) {
          if (!nativeConnected) {
            const msg = 'Enlace UDP nativo no conectado. Pulsa Vincular Tello → Conectar Directo UDP.';
            appendLog('sys', msg);
            return msg;
          }
          const res = await TelloNativeUdp.sendCommand({
            command: clean,
            fireAndForget: clean.startsWith('rc '),
          });
          if (!clean.startsWith('rc ')) {
            appendLog('rx', res.response);
          }
          return res.response;
        }

        if (physicalTransport === 'local-ws') {
          const ws = localWsRef.current;
          if (!ws || ws.readyState !== WebSocket.OPEN) {
            const msg = 'Puente local desconectado. Ejecuta node tello-bridge.mjs y pulsa Vincular Tello.';
            appendLog('sys', msg);
            return msg;
          }
          ws.send(JSON.stringify({ type: 'send_command', command: clean }));
          if (clean.startsWith('rc ')) return 'sent';
          return await new Promise<string>((resolve) => {
            const timer = setTimeout(() => {
              pendingLocalRespRef.current = null;
              resolve(`Sin respuesta de ${telloIp}:8889 (verifica Wi-Fi TELLO-XXXXXX)`);
            }, 3000);
            pendingLocalRespRef.current = (resp) => {
              clearTimeout(timer);
              resolve(resp);
            };
          });
        }

        try {
          const resp = await fetch(apiUrl('/api/tello/command'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ command: clean }),
          });
          const data = await resp.json();
          const reply = data.response || (data.ok ? 'ok' : 'error');
          appendLog('rx', reply);
          return reply;
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Error de red';
          appendLog('sys', `Error UDP: ${msg}`);
          return msg;
        }
      } else {
        const res = applySimSdkCommand(simWorldRef.current, clean);
        appendLog('rx', res.response);
        setTelemetry(simWorldToTelemetry(simWorldRef.current));
        return res.response;
      }
    },
    [appendLog, linkMode, nativeConnected, physicalTransport, telloIp]
  );

  const handleToggleOutdoorMode = useCallback(async () => {
    const next = !outdoorMode;
    setOutdoorMode(next);
    if (next) {
      await executeSdkCommand('speed 85');
      appendLog('sys', 'Modo Exterior / Viento activado: velocidad 85 cm/s y HUD alto contraste.');
    } else {
      await executeSdkCommand('speed 50');
      appendLog('sys', 'Modo Exterior desactivado: velocidad estándar 50 cm/s.');
    }
  }, [appendLog, executeSdkCommand, outdoorMode]);

  const handleCapturePanorama360 = useCallback(async () => {
    if (panoramaBusy) return;
    setPanoramaBusy(true);
    appendLog('ai', 'Iniciando captura Panorámica 360° (8 ángulos)...');

    try {
      if (!telemetry.isFlying) {
        await executeSdkCommand('takeoff');
        await new Promise((r) => setTimeout(r, 900));
      }

      const frames: string[] = [];
      for (let i = 0; i < 8; i++) {
        const snap = fpvRef.current?.captureFrameBase64();
        if (snap) frames.push(snap);
        await executeSdkCommand('cw 45');
        await new Promise((r) => setTimeout(r, linkMode === 'simulator' ? 280 : 1200));
      }

      if (frames.length > 0) {
        const panoDataUrl = await stitchPanoramaFrames(frames);
        const res = await fetch(panoDataUrl);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const clip: RecordedClip = {
          id: `pano-${Date.now()}`,
          url,
          blob,
          filename: `tello_panorama360_${Date.now()}.png`,
          durationSec: 0,
          mode: 'panorama360',
          createdAt: formatClock(),
          kind: 'panorama',
        };
        setRecordedClips((prev) => [clip, ...prev.slice(0, 19)]);
        void saveClipToPhoneStorage(
          {
            id: clip.id,
            filename: clip.filename,
            durationSec: 0,
            mode: 'panorama360',
            createdAt: clip.createdAt,
            kind: 'panorama',
          },
          blob
        );
        appendLog('sys', `Panorámica 360° guardada en el celular (${frames.length} vistas): ${clip.filename}`);
      }
    } catch (err: unknown) {
      appendLog('sys', `Error en panorámica: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPanoramaBusy(false);
    }
  }, [appendLog, executeSdkCommand, linkMode, panoramaBusy, telemetry.isFlying]);

  const handleSelectCinematicShot = useCallback(
    async (mode: CinematicShotMode) => {
      setCinematicMode(mode);
      shotPhaseStartRef.current = Date.now();
      if (mode === 'none') {
        setAiAutopilotActive(false);
        if (isRecording) {
          fpvRef.current?.stopRecording();
          setIsRecording(false);
        }
        return;
      }

      if (!telemetry.isFlying) {
        await executeSdkCommand('takeoff');
      }
      setFaceTrackingActive(true);
      setAiAutopilotActive(true);
      if (!isRecording) {
        const started = fpvRef.current?.startRecording(mode);
        if (started) setIsRecording(true);
      }
      appendLog('ai', `Toma automática iniciada: ${mode.toUpperCase()} (grabación activa).`);
    },
    [appendLog, executeSdkCommand, isRecording, telemetry.isFlying]
  );

  // 30Hz Simulator Physics & Visual Servoing / Real Drone RC Stream Loop
  useEffect(() => {
    let lastTime = performance.now();
    let lastUiSync = 0;
    let lastHistorySample = 0;
    let lastUdpRcSend = 0;

    const tick = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      const curTelem = telemetryRef.current;
      const manual = manualRcRef.current;
      const manualActive =
        Math.abs(manual.lr) > 4 ||
        Math.abs(manual.fb) > 4 ||
        Math.abs(manual.ud) > 4 ||
        Math.abs(manual.yaw) > 4;

      const combinedRc: RcVector = manualActive ? manual : trackingRcRef.current;

      if (linkMode !== 'tello-udp') {
        stepSimWorld(simWorldRef.current, combinedRc, dt);
        if (now - lastUiSync > 90) {
          lastUiSync = now;
          const nextTelem = simWorldToTelemetry(simWorldRef.current);
          setTelemetry(nextTelem);
          if (now - lastHistorySample > 750) {
            lastHistorySample = now;
            setTelemetryHistory((prev) => [
              ...prev.slice(-59),
              {
                t: Date.now(),
                h: nextTelem.h,
                bat: nextTelem.bat,
                tof: nextTelem.tof,
                speed: Math.round(
                  Math.hypot(nextTelem.vgx, nextTelem.vgy, nextTelem.vgz)
                ),
              },
            ]);
          }
        }
      } else {
        const rcCmd = `rc ${combinedRc.lr} ${combinedRc.fb} ${combinedRc.ud} ${combinedRc.yaw}`;
        if (physicalTransport === 'native-android' && isNativeAndroid()) {
          if (
            now - lastUdpRcSend > 70 &&
            (manualActive || (faceTrackingActive && curTelem.isFlying)) &&
            nativeConnected
          ) {
            lastUdpRcSend = now;
            void TelloNativeUdp.sendCommand({ command: rcCmd, fireAndForget: true });
          }
        } else {
          const activeWs =
            physicalTransport === 'local-ws' ? localWsRef.current : serverWsRef.current;
          if (
            now - lastUdpRcSend > 70 &&
            (manualActive || (faceTrackingActive && curTelem.isFlying)) &&
            activeWs?.readyState === WebSocket.OPEN
          ) {
            lastUdpRcSend = now;
            activeWs.send(
              JSON.stringify({
                type: 'send_command',
                command: rcCmd,
                fireAndForget: true,
              })
            );
          }
        }
        if (now - lastHistorySample > 750) {
          lastHistorySample = now;
          setTelemetryHistory((prev) => [
            ...prev.slice(-59),
            {
              t: Date.now(),
              h: curTelem.h,
              bat: curTelem.bat,
              tof: curTelem.tof,
              speed: Math.round(Math.hypot(curTelem.vgx, curTelem.vgy, curTelem.vgz)),
            },
          ]);
        }
      }
    }, 33);

    return () => clearInterval(tick);
  }, [linkMode, physicalTransport, faceTrackingActive, nativeConnected]);

  const handleLocalFacesDetected = useCallback(
    (faces: DetectedFace[]) => {
      if (faces.length > 0 || lastFaceCountRef.current > 0) {
        lastFaceCountRef.current = faces.length;
        setDetectedFaces(faces);
      }

      const curTelem = telemetryRef.current;
      if (!curTelem.isFlying || (!faceTrackingActive && cinematicMode === 'none')) {
        trackingRcRef.current = { lr: 0, fb: 0, ud: 0, yaw: 0 };
        return;
      }

      const tofDanger = curTelem.tof < 32;

      if (faces.length === 0) {
        if (cinematicMode === 'orbit' || cinematicMode === 'tracking' || cinematicMode === 'helix') {
          trackingRcRef.current = { lr: 0, fb: 0, ud: 0, yaw: 20 };
        } else {
          trackingRcRef.current = { lr: 0, fb: 0, ud: 0, yaw: 0 };
        }
        return;
      }

      const target = [...faces].sort(
        (a, b) =>
          (b.box.xmax - b.box.xmin) * (b.box.ymax - b.box.ymin) -
          (a.box.xmax - a.box.xmin) * (a.box.ymax - a.box.ymin)
      )[0];

      const faceCenterX = (target.box.xmin + target.box.xmax) / 2;
      const faceCenterY = (target.box.ymin + target.box.ymax) / 2;
      const errX = faceCenterX - 500;
      const errY = 430 - faceCenterY;
      const errDist = target.estimatedDistanceCm - 175;

      const yawTrack = Math.abs(errX) > 30 ? Math.max(-45, Math.min(45, Math.round(errX * 0.14))) : 0;
      const udTrack = Math.abs(errY) > 40 ? Math.max(-35, Math.min(35, Math.round(errY * 0.12))) : 0;

      if (cinematicMode === 'orbit') {
        trackingRcRef.current = {
          lr: 26,
          fb: tofDanger ? -20 : Math.abs(errDist) > 30 ? Math.round(errDist * 0.15) : 0,
          ud: udTrack,
          yaw: Math.max(-45, Math.min(45, -18 + yawTrack)),
        };
      } else if (cinematicMode === 'helix') {
        trackingRcRef.current = {
          lr: 24,
          fb: tofDanger ? -20 : Math.abs(errDist) > 35 ? Math.round(errDist * 0.12) : 0,
          ud: curTelem.h < 280 ? 18 : 0,
          yaw: Math.max(-45, Math.min(45, -16 + yawTrack)),
        };
      } else if (cinematicMode === 'boomerang') {
        const elapsed = (Date.now() - shotPhaseStartRef.current) % 8000;
        const goingOut = elapsed < 4000;
        trackingRcRef.current = {
          lr: 0,
          fb: goingOut ? -24 : 24,
          ud: goingOut ? 16 : -14,
          yaw: yawTrack,
        };
      } else if (cinematicMode === 'dronie') {
        trackingRcRef.current = {
          lr: 0,
          fb: -24,
          ud: 18,
          yaw: yawTrack,
        };
      } else if (cinematicMode === 'crane') {
        trackingRcRef.current = {
          lr: 0,
          fb: 0,
          ud: 24,
          yaw: yawTrack,
        };
      } else {
        const fb = tofDanger
          ? -25
          : Math.abs(errDist) > 25
          ? Math.max(-35, Math.min(35, Math.round(errDist * 0.25)))
          : 0;
        trackingRcRef.current = { lr: 0, fb, ud: udTrack, yaw: yawTrack };
      }
    },
    [cinematicMode, faceTrackingActive]
  );

  const runGeminiFrameAnalysis = useCallback(async () => {
    if (aiBusyRef.current) return;
    const frameBase64 = fpvRef.current?.captureFrameBase64();
    if (!frameBase64) return;

    aiBusyRef.current = true;
    setAiBusy(true);
    setAiError(null);

    try {
      if (!hasConfiguredRemoteApi()) {
        throw new Error(
          'Configura la URL de tu servidor IA Gemini en Vincular Tello para usar IA dentro de la APK.'
        );
      }
      const resp = await fetch(apiUrl('/api/ai/analyze-frame'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: frameBase64,
          mimeType: 'image/jpeg',
          telemetry,
          missionGoal,
          faceTrackingActive,
          cinematicMode,
          recentActions: recentAiActionsRef.current,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Error en análisis visual Gemini');
      }

      const analysis = data as AiVisionAnalysis;
      setAiAnalysis(analysis);

      const cmd = analysis.navigationDecision.sdkCommand?.trim() || 'hover';
      appendLog(
        'ai',
        `Gemini (${analysis.latencyMs}ms): ${cmd} — ${analysis.navigationDecision.reason}`
      );
      recentAiActionsRef.current = [...recentAiActionsRef.current.slice(-6), cmd];

      if (aiAutopilotActive && cmd !== 'hover') {
        if (!telemetry.isFlying && cmd !== 'land') {
          await executeSdkCommand('takeoff');
        }
        await executeSdkCommand(cmd);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Fallo en Piloto IA';
      setAiError(msg);
      appendLog('sys', `Error IA: ${msg}`);
    } finally {
      aiBusyRef.current = false;
      setAiBusy(false);
    }
  }, [
    aiAutopilotActive,
    appendLog,
    cinematicMode,
    executeSdkCommand,
    faceTrackingActive,
    missionGoal,
    telemetry,
  ]);

  useEffect(() => {
    if (!aiAutopilotActive) return;
    const timer = setInterval(() => {
      runGeminiFrameAnalysis();
    }, aiIntervalMs);
    return () => clearInterval(timer);
  }, [aiAutopilotActive, aiIntervalMs, runGeminiFrameAnalysis]);

  const formattedFlightTime = `${String(Math.floor(telemetry.time / 60)).padStart(2, '0')}:${String(
    telemetry.time % 60
  ).padStart(2, '0')}`;

  const batteryThreshold = outdoorMode ? 22 : 18;
  const vpsCeilingWarning = outdoorMode && telemetry.h > 850;

  return (
    <div className="min-h-screen bg-[#07090E] text-slate-200 flex flex-col pb-16 md:pb-0">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="h-14 border-b border-slate-800 bg-[#0B0E17] px-4 md:px-6 flex items-center justify-between gap-4 md:gap-8 shrink-0">
        <button
          onClick={() => setActiveTab('cockpit')}
          className="font-display text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 hover:text-cyan-300 transition-colors"
        >
          TelloAero
        </button>

        {/* Desktop Nav Links (hidden on narrow mobile; mobile uses fixed bottom thumb tab bar) */}
        <nav className="hidden md:flex items-center gap-6 overflow-x-auto">
          {(
            [
              ['cockpit', 'Cabina FPV'],
              ['ai', 'Piloto IA'],
              ['firmware', 'Firmware y Puente'],
              ['console', 'Consola SDK'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`text-sm font-medium py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === id
                  ? 'border-cyan-400 text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="shrink-0">
          <button
            onClick={() => setConnectModalOpen(true)}
            className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 transition-colors whitespace-nowrap shrink-0"
          >
            Vincular Tello
          </button>
        </div>
      </header>

      {/* Top Telemetry Ribbon */}
      <div className="border-b border-slate-800/90 bg-[#090C14] px-4 md:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3 md:gap-5 font-mono tabular-nums">
          <span
            className={`font-semibold ${
              telemetry.bat <= batteryThreshold
                ? 'text-rose-400'
                : vpsCeilingWarning
                ? 'text-amber-400'
                : telemetry.isFlying
                ? 'text-cyan-400'
                : 'text-emerald-400'
            }`}
          >
            {telemetry.bat <= batteryThreshold
              ? '▲ Batería Baja'
              : vpsCeilingWarning
              ? '▲ Límite VPS Exterior'
              : telemetry.isFlying
              ? '● En Vuelo'
              : '● En Tierra'}
          </span>
          <span className="text-slate-400">
            BAT <strong className="text-slate-100">{telemetry.bat}%</strong>
          </span>
          <span className="text-slate-400">
            ALT <strong className="text-cyan-300">{telemetry.h} cm</strong>
          </span>
          <span className="text-slate-400">
            ToF <strong className="text-slate-100">{telemetry.tof} cm</strong>
          </span>
          <span className="hidden sm:inline text-slate-400">
            TEMP <strong className="text-slate-100">{telemetry.temph}°C</strong>
          </span>
          <span className="hidden sm:inline text-slate-400">
            YAW <strong className="text-slate-100">{telemetry.yaw}°</strong>
          </span>
          <span className="text-slate-400">
            T+<strong className="text-slate-100">{formattedFlightTime}</strong>
          </span>
        </div>

        <div className="hidden sm:flex items-center gap-3 text-xs text-slate-400">
          <span>
            Enlace:{' '}
            <strong className="text-slate-200">
              {linkMode === 'simulator'
                ? 'Simulador 3D'
                : bridgeStatus.udpStateActive
                ? `Tello Real (${telloIp})`
                : nativeConnected
                ? 'UDP Nativo Listo'
                : localWsConnected
                ? 'Puente Local Listo'
                : 'Tello UDP Espera'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Rostros: <strong className="font-mono tabular-nums text-cyan-300">{detectedFaces.length}</strong>
          </span>
          {outdoorMode && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-300 font-mono">EXTERIOR 85cm/s</span>
            </>
          )}
        </div>
      </div>

      {/* Main Content Workspace */}
      <main className="flex-1 p-3 md:p-5 max-w-[1600px] w-full mx-auto">
        {activeTab === 'cockpit' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 md:gap-5 items-stretch">
            {/* Control Column: second on mobile (thumb zone below FPV!), first on desktop */}
            <aside className="order-2 lg:order-1 lg:col-span-4 xl:col-span-3 bg-[#111827] border border-slate-800 rounded-lg p-4 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                {/* Virtual Joysticks first on mobile thumb zone! */}
                <div className="lg:border-b lg:border-slate-800 lg:pb-3">
                  <VirtualJoysticks
                    onChange={(rc) => {
                      manualRcRef.current = rc;
                    }}
                  />
                </div>

                {/* Primary Flight Actions */}
                <div className="space-y-2 border-t lg:border-t-0 border-slate-800 pt-3 lg:pt-0">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => executeSdkCommand('takeoff')}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ArrowUp className="w-4 h-4" /> Despegar
                    </button>
                    <button
                      onClick={() => executeSdkCommand('land')}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-semibold bg-[#0B0E17] border border-slate-700 text-slate-100 rounded-md hover:border-slate-500 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ArrowDown className="w-4 h-4" /> Aterrizar
                    </button>
                  </div>
                  <button
                    onClick={() => executeSdkCommand('emergency')}
                    className="min-h-[44px] w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold bg-rose-950/60 border border-rose-800/80 text-rose-200 rounded-md hover:bg-rose-900/70 transition-colors whitespace-nowrap shrink-0"
                  >
                    <OctagonAlert className="w-4 h-4" /> Parada de Emergencia
                  </button>
                </div>

                {/* Source Link + Outdoor Mode */}
                <div className="border-t border-slate-800 pt-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Cámara del Dron / Enlace
                    </span>
                    <button
                      onClick={() => setConnectModalOpen(true)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-400 hover:text-cyan-300"
                    >
                      <Wifi className="w-3 h-3" /> Conectar
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-[#07090E] border border-slate-800 rounded-md">
                    {(
                      [
                        ['simulator', 'Simulador 3D'],
                        ['tello-udp', 'Dron Tello (UDP)'],
                      ] as const
                    ).map(([m, lbl]) => (
                      <button
                        key={m}
                        onClick={() => {
                          setLinkMode(m);
                          if (
                            m === 'tello-udp' &&
                            !nativeConnected &&
                            !localWsConnected &&
                            !bridgeStatus.udpStateActive
                          ) {
                            setConnectModalOpen(true);
                          }
                        }}
                        className={`min-h-[38px] py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                          linkMode === m
                            ? 'bg-cyan-500/20 text-cyan-300'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  <button
                    onClick={handleToggleOutdoorMode}
                    className={`min-h-[42px] w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                      outdoorMode
                        ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                        : 'bg-[#07090E] border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Sun className="w-4 h-4" /> Modo Exterior / Viento
                    </span>
                    <span className="font-mono text-[11px]">
                      {outdoorMode ? '85 cm/s' : 'NORMAL'}
                    </span>
                  </button>
                </div>

                {/* Flips & Speed */}
                <div className="space-y-2 border-t border-slate-800 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-400">Acrobacia:</span>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          ['f', 'Adel'],
                          ['b', 'Atrás'],
                          ['l', 'Izq'],
                          ['r', 'Der'],
                        ] as const
                      ).map(([dir, lbl]) => (
                        <button
                          key={dir}
                          onClick={() => executeSdkCommand(`flip ${dir}`)}
                          className="min-h-[36px] px-2 py-1 text-[11px] font-mono bg-[#07090E] border border-slate-800 hover:border-cyan-500/50 text-slate-300 rounded transition-colors"
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="text-slate-400">Velocidad SDK</span>
                      <span className="font-mono tabular-nums text-cyan-300">
                        {telemetry.speedSetting} cm/s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={5}
                      value={telemetry.speedSetting}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setTelemetry((p) => ({ ...p, speedSetting: val }));
                        executeSdkCommand(`speed ${val}`);
                      }}
                      className="w-full accent-cyan-500"
                    />
                  </div>
                </div>
              </div>

              {/* AI Vision, Outdoor Auto-Shots & Drone Video Recording */}
              <div className="border-t border-slate-800 pt-3 space-y-2">
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Tomas Automáticas e IA
                </div>
                <button
                  onClick={() => setFaceTrackingActive((v) => !v)}
                  className={`min-h-[42px] w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                    faceTrackingActive
                      ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200'
                      : 'bg-[#07090E] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <ScanFace className="w-4 h-4" /> Seguimiento Facial PID
                  </span>
                  <span className="font-mono text-[11px]">
                    {faceTrackingActive ? 'ACTIVO' : 'OFF'}
                  </span>
                </button>

                <button
                  onClick={() => setAiAutopilotActive((v) => !v)}
                  className={`min-h-[42px] w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                    aiAutopilotActive
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                      : 'bg-[#07090E] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Bot className="w-4 h-4" /> Piloto IA Tiempo Real
                  </span>
                  <span className="font-mono text-[11px]">
                    {aiAutopilotActive ? 'AUTO' : 'MANUAL'}
                  </span>
                </button>

                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <button
                    onClick={() =>
                      handleSelectCinematicShot(cinematicMode === 'orbit' ? 'none' : 'orbit')
                    }
                    className={`min-h-[40px] py-1.5 px-2 text-[11px] font-medium rounded border transition-colors ${
                      cinematicMode === 'orbit'
                        ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-200'
                        : 'bg-[#07090E] border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    Órbita 360°
                  </button>
                  <button
                    onClick={() =>
                      handleSelectCinematicShot(cinematicMode === 'dronie' ? 'none' : 'dronie')
                    }
                    className={`min-h-[40px] py-1.5 px-2 text-[11px] font-medium rounded border transition-colors ${
                      cinematicMode === 'dronie'
                        ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-200'
                        : 'bg-[#07090E] border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    Dronie Auto
                  </button>
                  <button
                    onClick={() =>
                      handleSelectCinematicShot(cinematicMode === 'helix' ? 'none' : 'helix')
                    }
                    className={`min-h-[40px] py-1.5 px-2 text-[11px] font-medium rounded border transition-colors ${
                      cinematicMode === 'helix'
                        ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-200'
                        : 'bg-[#07090E] border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    Espiral Exterior
                  </button>
                  <button
                    onClick={handleCapturePanorama360}
                    disabled={panoramaBusy}
                    className="min-h-[40px] py-1.5 px-2 text-[11px] font-medium rounded border bg-[#07090E] border-slate-800 text-cyan-300 hover:border-cyan-500/50 disabled:opacity-50 transition-colors"
                  >
                    {panoramaBusy ? '360°...' : 'Panorámica 360°'}
                  </button>
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => handleToggleRecording()}
                    className={`min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                      isRecording
                        ? 'bg-rose-600 border-rose-500 text-white hover:bg-rose-500'
                        : 'bg-[#0B0E17] border-slate-700 hover:border-cyan-500/50 text-slate-200'
                    }`}
                  >
                    {isRecording ? <Square className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5 text-rose-400" />}
                    {isRecording ? `Detener (${recordingSeconds}s)` : 'Grabar Toma'}
                  </button>
                  <button
                    onClick={runGeminiFrameAnalysis}
                    disabled={aiBusy}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium bg-[#0B0E17] border border-slate-700 hover:border-cyan-500/50 text-slate-200 rounded-md disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Eye className="w-3.5 h-3.5 text-cyan-400" />
                    {aiBusy ? '...' : 'IA'}
                  </button>
                  <button
                    onClick={() => setShowHud((v) => !v)}
                    className="min-h-[44px] inline-flex items-center justify-center py-2 px-3 text-xs font-medium bg-[#0B0E17] border border-slate-700 text-slate-300 rounded-md hover:border-slate-500 transition-colors"
                    title="Mostrar / Ocultar HUD"
                  >
                    <Compass className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </aside>

            {/* Main FPV Viewport + Bottom Telemetry Tray (First on mobile!) */}
            <div className="order-1 lg:order-2 lg:col-span-8 xl:col-span-9 flex flex-col gap-4 md:gap-5">
              <div className="aspect-video w-full max-h-[560px]">
                <FpvHudCanvas
                  ref={fpvRef}
                  linkMode={linkMode}
                  simWorldRef={simWorldRef}
                  telemetry={telemetry}
                  bridgeStatus={bridgeStatus}
                  latestTelloFrameBase64={latestTelloFrameBase64}
                  aiAnalysis={aiAnalysis}
                  faceTrackingActive={faceTrackingActive}
                  showHud={showHud}
                  outdoorMode={outdoorMode}
                  isRecording={isRecording}
                  recordingSeconds={recordingSeconds}
                  cinematicMode={cinematicMode}
                  onLocalFacesDetected={handleLocalFacesDetected}
                  onSwitchMode={setLinkMode}
                  onOpenConnectModal={() => setConnectModalOpen(true)}
                  onClipReady={handleClipReady}
                />
              </div>

              {(recordedClips.length > 0 || aiAnalysis || aiError) && (
                <div className="bg-[#111827] border border-slate-800 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  {aiError ? (
                    <span className="text-rose-300">{aiError}</span>
                  ) : aiAnalysis ? (
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono font-semibold text-cyan-300 shrink-0">
                        IA → {aiAnalysis.navigationDecision.sdkCommand}
                      </span>
                      <span className="text-slate-300 truncate">{aiAnalysis.sceneSummary}</span>
                    </div>
                  ) : (
                    <span className="text-slate-300">
                      Captura lista para descargar sin superposiciones HUD.
                    </span>
                  )}

                  {recordedClips[0] && (
                    <button
                      onClick={() => handleSaveClipToPhone(recordedClips[0])}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 transition-colors shrink-0"
                    >
                      <Smartphone className="w-3.5 h-3.5" />{' '}
                      {recordedClips[0].kind === 'panorama'
                        ? 'Guardar 360° en Cel'
                        : `Guardar en Cel (${recordedClips[0].durationSec}s)`}
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                <div className="xl:col-span-7 bg-[#111827] border border-slate-800 rounded-lg p-4 h-[196px]">
                  <TelemetryCharts history={telemetryHistory} />
                </div>

                <div className="xl:col-span-5 bg-[#111827] border border-slate-800 rounded-lg p-4 h-[196px] flex flex-col">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-medium text-slate-200">
                      Registro SDK e Inferencias
                    </span>
                    <button
                      onClick={() => executeSdkCommand('cw 45')}
                      className="inline-flex items-center gap-1 text-[11px] font-mono text-cyan-400 hover:text-cyan-300"
                    >
                      <RotateCw className="w-3 h-3" /> Probar cw 45
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto bg-[#07090E] border border-slate-800 rounded p-2.5 font-mono text-[11px] space-y-1">
                    {logs.slice(-14).map((entry) => (
                      <div key={entry.id} className="flex gap-2">
                        <span className="text-slate-500 shrink-0 tabular-nums">
                          {entry.timestamp}
                        </span>
                        <span
                          className={`shrink-0 ${
                            entry.direction === 'tx'
                              ? 'text-cyan-400'
                              : entry.direction === 'rx'
                              ? 'text-emerald-400'
                              : entry.direction === 'ai'
                              ? 'text-amber-400'
                              : 'text-slate-400'
                          }`}
                        >
                          [{entry.direction.toUpperCase()}]
                        </span>
                        <span className="text-slate-300 truncate">{entry.message}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'ai' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center bg-[#111827] border border-slate-800 rounded-lg p-4">
              <div className="lg:col-span-5 aspect-video max-h-[240px]">
                <FpvHudCanvas
                  ref={fpvRef}
                  linkMode={linkMode}
                  simWorldRef={simWorldRef}
                  telemetry={telemetry}
                  bridgeStatus={bridgeStatus}
                  latestTelloFrameBase64={latestTelloFrameBase64}
                  aiAnalysis={aiAnalysis}
                  faceTrackingActive={faceTrackingActive}
                  showHud={showHud}
                  outdoorMode={outdoorMode}
                  isRecording={isRecording}
                  recordingSeconds={recordingSeconds}
                  cinematicMode={cinematicMode}
                  onLocalFacesDetected={handleLocalFacesDetected}
                  onSwitchMode={setLinkMode}
                  onOpenConnectModal={() => setConnectModalOpen(true)}
                  onClipReady={handleClipReady}
                />
              </div>
              <div className="lg:col-span-7 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-slate-100">
                    Visor Activo de la Cámara del Dron
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => handleToggleRecording()}
                      className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors ${
                        isRecording
                          ? 'bg-rose-600 text-white hover:bg-rose-500'
                          : 'bg-[#0B0E17] border border-slate-700 text-slate-200 hover:border-slate-500'
                      }`}
                    >
                      {isRecording ? `Detener REC (${recordingSeconds}s)` : 'Grabar Video'}
                    </button>
                    <button
                      onClick={() => executeSdkCommand('takeoff')}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 transition-colors"
                    >
                      Despegar
                    </button>
                    <button
                      onClick={() => executeSdkCommand('land')}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#0B0E17] border border-slate-700 text-slate-200 rounded hover:border-slate-500 transition-colors"
                    >
                      Aterrizar
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  El agente Gemini Vision analiza exclusivamente la cámara del dron (flujo H.264 UDP
                  :11111 del Tello o Simulador 3D) para seguimiento de sujetos, evasión de obstáculos,
                  tomas al aire libre y panorámicas 360° limpias.
                </p>
                <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-300 pt-1">
                  <span>Estado: {telemetry.isFlying ? 'En Vuelo' : 'En Tierra'}</span>
                  <span>Altura: {telemetry.h} cm</span>
                  <span>ToF: {telemetry.tof} cm</span>
                  <span>Rostros en cuadro: {detectedFaces.length}</span>
                </div>
              </div>
            </div>

            <AiPilotPanel
              aiAutopilotActive={aiAutopilotActive}
              onToggleAutopilot={() => setAiAutopilotActive((v) => !v)}
              aiIntervalMs={aiIntervalMs}
              onChangeInterval={setAiIntervalMs}
              missionGoal={missionGoal}
              onChangeMissionGoal={setMissionGoal}
              cinematicMode={cinematicMode}
              onSelectCinematicShot={handleSelectCinematicShot}
              outdoorMode={outdoorMode}
              onToggleOutdoorMode={handleToggleOutdoorMode}
              panoramaBusy={panoramaBusy}
              onCapturePanorama360={handleCapturePanorama360}
              recordedClips={recordedClips}
              onSaveClipToPhone={handleSaveClipToPhone}
              onDeleteClip={handleDeleteClip}
              aiAnalysis={aiAnalysis}
              aiBusy={aiBusy}
              aiError={aiError}
              onRunSingleFrameAnalysis={runGeminiFrameAnalysis}
              onExecuteSdkCommand={async (cmd) => {
                await executeSdkCommand(cmd);
              }}
            />
          </div>
        )}

        {activeTab === 'firmware' && (
          <FirmwareBridgePanel
            bridgeStatus={bridgeStatus}
            onExecuteSdkCommand={executeSdkCommand}
          />
        )}

        {activeTab === 'console' && (
          <SdkConsolePanel
            logs={logs}
            onExecuteCommand={executeSdkCommand}
            onClearLogs={() => setLogs([])}
          />
        )}
      </main>

      {/* Mobile Fixed Thumb-Zone Bottom Tab Bar (< 15% mobile height) */}
      <nav
        aria-label="Navegación móvil"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-[#0B0E17]/95 backdrop-blur-md border-t border-slate-800 grid grid-cols-4 items-center"
      >
        {(
          [
            ['cockpit', 'Cabina', Camera],
            ['ai', 'Tomas IA', Navigation],
            ['firmware', 'Puente', Cpu],
            ['console', 'SDK', Terminal],
          ] as const
        ).map(([id, label, Icon]) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                active ? 'text-cyan-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <TelloConnectModal
        open={connectModalOpen}
        onClose={() => setConnectModalOpen(false)}
        transport={physicalTransport}
        localWsUrl={localWsUrl}
        telloIp={telloIp}
        localWsConnected={localWsConnected}
        nativeConnected={nativeConnected}
        bridgeStatus={bridgeStatus}
        onConnectNativeAndroid={connectToNativeAndroid}
        onConnectLocalWs={connectToLocalBridge}
        onConnectServerUdp={connectToServerUdp}
        onSendTestCommand={executeSdkCommand}
      />
    </div>
  );
}
