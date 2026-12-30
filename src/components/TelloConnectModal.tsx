import React, { useEffect, useState } from 'react';
import { X, Wifi, Download, Check, RefreshCw, Terminal, Smartphone, Radio, Cpu } from 'lucide-react';
import type { BridgeStatus } from '../types/tello';
import { apiUrl, getApiBaseUrl, setApiBaseUrl } from '../utils/apiConfig';
import { isNativeAndroid } from '../utils/telloNative';

export type PhysicalTransport = 'native-android' | 'local-ws' | 'server-udp';
type ModalMethod = 'native' | 'android' | 'router-ap';

interface TelloConnectModalProps {
  open: boolean;
  onClose: () => void;
  transport: PhysicalTransport;
  localWsUrl: string;
  telloIp: string;
  localWsConnected: boolean;
  nativeConnected: boolean;
  bridgeStatus: BridgeStatus;
  onConnectNativeAndroid: (ip: string) => Promise<string>;
  onConnectLocalWs: (wsUrl: string, ip: string) => void;
  onConnectServerUdp: (ip: string) => Promise<string>;
  onSendTestCommand: (cmd: string) => Promise<string>;
}

export const TelloConnectModal: React.FC<TelloConnectModalProps> = ({
  open,
  onClose,
  localWsUrl,
  telloIp,
  localWsConnected,
  nativeConnected,
  bridgeStatus,
  onConnectNativeAndroid,
  onConnectLocalWs,
  onSendTestCommand,
}) => {
  const nativePlatform = isNativeAndroid();
  const [method, setMethod] = useState<ModalMethod>(nativePlatform ? 'native' : 'native');
  const [wsInput, setWsInput] = useState(localWsUrl);
  const [ipInput, setIpInput] = useState(telloIp);
  const [apiBaseInput, setApiBaseInput] = useState(getApiBaseUrl());
  const [scriptText, setScriptText] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setWsInput(localWsUrl);
    setIpInput(telloIp);
    setApiBaseInput(getApiBaseUrl());
    setMethod(nativePlatform ? 'native' : 'android');
    fetch(apiUrl('/api/bridge/script'))
      .then((r) => r.text())
      .then(setScriptText)
      .catch(() => {});
  }, [open, localWsUrl, telloIp, nativePlatform]);

  if (!open) return null;

  const handleDownload = () => {
    if (!scriptText) return;
    const blob = new Blob([scriptText], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tello-bridge.mjs';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyCmd = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleSaveApiUrl = () => {
    setApiBaseUrl(apiBaseInput);
    setTestResult(
      apiBaseInput.trim()
        ? `Servidor IA Gemini guardado: ${apiBaseInput.trim()}`
        : 'Servidor IA restaurado a ruta relativa.'
    );
  };

  const handleConnect = async () => {
    setTesting(true);
    setTestResult(null);
    const targetIp = ipInput.trim() || '192.168.10.1';

    if (apiBaseInput.trim() !== getApiBaseUrl()) {
      setApiBaseUrl(apiBaseInput);
    }

    if (method === 'native' && nativePlatform) {
      try {
        const resp = await onConnectNativeAndroid(targetIp);
        setTestResult(`Enlace Nativo UDP → ${resp}`);
      } catch (err: unknown) {
        setTestResult(err instanceof Error ? err.message : 'No se pudo conectar UDP nativo');
      } finally {
        setTesting(false);
      }
      return;
    }

    if (method === 'native' && !nativePlatform) {
      setTestResult(
        'Para conectar sin Termux abre la APK nativa compilada desde GitHub Actions en tu celular Android.'
      );
      setTesting(false);
      return;
    }

    onConnectLocalWs(wsInput.trim() || 'ws://127.0.0.1:8765', targetIp);
    setTimeout(async () => {
      const resp = await onSendTestCommand('command');
      await onSendTestCommand('streamon');
      setTestResult(`Handshake SDK → ${resp}`);
      setTesting(false);
    }, 650);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#111827] border border-slate-700 rounded-lg overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-[#0B0E17]">
          <div className="flex items-center gap-2.5">
            <Wifi className="w-4 h-4 text-cyan-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              {nativePlatform
                ? 'Vincular DJI Tello Directo (APK Nativa)'
                : 'Vincular DJI Tello al Celular'}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-100 rounded transition-colors"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              onClick={() => setMethod('native')}
              className={`text-left p-3 rounded-md border transition-colors min-h-[44px] ${
                method === 'native'
                  ? 'bg-cyan-500/15 border-cyan-500/60'
                  : 'bg-[#0B0E17] border-slate-800 hover:border-slate-600'
              }`}
            >
              <div className="text-xs font-semibold text-cyan-300 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5" /> APK Nativa
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Sin Termux ni PC. UDP directo y H.264 por hardware.
              </p>
            </button>

            <button
              onClick={() => setMethod('android')}
              className={`text-left p-3 rounded-md border transition-colors min-h-[44px] ${
                method === 'android'
                  ? 'bg-cyan-500/15 border-cyan-500/60'
                  : 'bg-[#0B0E17] border-slate-800 hover:border-slate-600'
              }`}
            >
              <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-emerald-400" /> Web + Termux
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Puente local opcional desde navegador Chrome Android.
              </p>
            </button>

            <button
              onClick={() => setMethod('router-ap')}
              className={`text-left p-3 rounded-md border transition-colors min-h-[44px] ${
                method === 'router-ap'
                  ? 'bg-cyan-500/15 border-cyan-500/60'
                  : 'bg-[#0B0E17] border-slate-800 hover:border-slate-600'
              }`}
            >
              <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-amber-400" /> Hotspot / AP
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Tello EDU en modo estación o puente Raspberry Pi.
              </p>
            </button>
          </div>

          {method === 'native' && (
            <div className="bg-[#07090E] border border-slate-800 rounded-md p-4 space-y-3 text-xs text-slate-300 leading-relaxed">
              <div className="font-semibold text-cyan-300">
                {nativePlatform
                  ? 'Modo Nativo Android Activo — Cero Termux, Cero PC'
                  : 'Compila e instala la APK nativa desde GitHub Actions'}
              </div>
              <ol className="space-y-2 list-decimal list-inside">
                <li>
                  Conecta el Wi-Fi de tu celular Android a <span className="font-mono text-cyan-300">TELLO-XXXXXX</span>.
                </li>
                <li>
                  La APK enlaza <strong>solo los sockets UDP</strong> al Wi-Fi del dron para conservar tus datos móviles 4G/5G activos para la IA Gemini.
                </li>
                <li>
                  El video H.264 se decodifica por hardware (<strong>MediaCodec</strong>) y las grabaciones se guardan directo en tu <strong>Galería</strong> (<span className="font-mono">Movies/TelloAero</span> y <span className="font-mono">Pictures/TelloAero</span>).
                </li>
              </ol>

              {!nativePlatform && (
                <div className="p-2.5 bg-[#111827] border border-amber-500/40 rounded text-[11px] text-amber-200">
                  Ahora estás viendo la versión web. Sincroniza el proyecto con GitHub: la pestaña{' '}
                  <strong>Actions → Build TelloAero Android APK</strong> compilará automáticamente tu archivo{' '}
                  <span className="font-mono">TelloAero-APK</span> listo para instalar.
                </div>
              )}

              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                <label className="block text-[11px] font-medium text-slate-400">
                  URL de tu propio Servidor IA Gemini (opcional — sin servidor el dron y las tomas funcionan al 100% local)
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={apiBaseInput}
                    onChange={(e) => setApiBaseInput(e.target.value)}
                    placeholder="https://tu-servidor-telloaero.run.app"
                    className="flex-1 bg-[#111827] border border-slate-800 rounded px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={handleSaveApiUrl}
                    className="min-h-[38px] px-3 text-xs font-medium bg-[#111827] border border-slate-700 text-slate-200 rounded hover:border-cyan-500/60 shrink-0"
                  >
                    Guardar URL
                  </button>
                </div>
              </div>
            </div>
          )}

          {method === 'android' && (
            <div className="bg-[#07090E] border border-slate-800 rounded-md p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-200">
                Opción alternativa desde navegador Chrome Android (con Termux):
              </div>
              <ol className="text-xs text-slate-300 space-y-2 list-decimal list-inside leading-relaxed">
                <li>
                  Instala Termux y ejecuta una vez:
                  <div className="mt-1 flex items-center gap-2">
                    <code className="flex-1 bg-[#111827] border border-slate-800 px-2.5 py-1.5 rounded text-[11px] font-mono text-cyan-300 overflow-x-auto">
                      termux-setup-storage && pkg install nodejs ffmpeg -y
                    </code>
                    <button
                      onClick={() =>
                        handleCopyCmd('install', 'termux-setup-storage && pkg install nodejs ffmpeg -y')
                      }
                      className="min-h-[36px] px-2.5 py-1.5 text-[11px] bg-[#111827] border border-slate-700 rounded text-slate-200 shrink-0"
                    >
                      {copiedKey === 'install' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : 'Copiar'}
                    </button>
                  </div>
                </li>
                <li>
                  <button
                    onClick={handleDownload}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" /> Descargar tello-bridge.mjs
                  </button>
                </li>
                <li>
                  Conecta al Wi-Fi <span className="font-mono text-cyan-300">TELLO-XXXXXX</span> y corre:
                  <div className="mt-1 flex items-center gap-2">
                    <code className="flex-1 bg-[#111827] border border-slate-800 px-2.5 py-1.5 rounded text-[11px] font-mono text-cyan-300 overflow-x-auto">
                      node ~/storage/downloads/tello-bridge.mjs
                    </code>
                    <button
                      onClick={() => handleCopyCmd('run', 'node ~/storage/downloads/tello-bridge.mjs')}
                      className="min-h-[36px] px-2.5 py-1.5 text-[11px] bg-[#111827] border border-slate-700 rounded text-slate-200 shrink-0"
                    >
                      {copiedKey === 'run' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : 'Copiar'}
                    </button>
                  </div>
                </li>
              </ol>
            </div>
          )}

          {method === 'router-ap' && (
            <div className="bg-[#07090E] border border-slate-800 rounded-md p-4 space-y-2.5 text-xs text-slate-300 leading-relaxed">
              <div className="font-semibold text-slate-200">
                Conexión con datos móviles + IA Gemini en Tello EDU / iPhone:
              </div>
              <p>
                Con un <strong className="text-slate-100">Tello EDU</strong> en modo estación (<span className="font-mono text-cyan-300">ap SSID PASS</span>) unido al Hotspot de tu celular, el dron recibe una IP local (ej. <span className="font-mono">192.168.43.xxx</span>).
              </p>
              <p className="text-slate-400">
                En iPhone/iOS, ejecuta <span className="font-mono text-slate-200">node tello-bridge.mjs</span> en una Raspberry Pi Zero W e ingresa su IP abajo.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {method !== 'native' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  URL del Puente WebSocket
                </label>
                <input
                  type="text"
                  value={wsInput}
                  onChange={(e) => setWsInput(e.target.value)}
                  className="w-full bg-[#07090E] border border-slate-800 rounded px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </div>
            )}
            <div className={method === 'native' ? 'sm:col-span-2' : ''}>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                IP del Dron Tello (192.168.10.1 por defecto)
              </label>
              <input
                type="text"
                value={ipInput}
                onChange={(e) => setIpInput(e.target.value)}
                className="w-full bg-[#07090E] border border-slate-800 rounded px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <div className="bg-[#07090E] border border-slate-800 rounded-md p-3.5 space-y-2 text-xs font-mono">
            <div className="text-slate-400 flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-cyan-400" /> Estado del Enlace Físico
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
              <div className={nativeConnected || localWsConnected ? 'text-emerald-400' : 'text-slate-400'}>
                {nativeConnected
                  ? '● UDP Nativo Android Activo'
                  : localWsConnected
                  ? '● Puente WebSocket Conectado'
                  : '○ Sin enlace UDP/Puente'}
              </div>
              <div className={bridgeStatus.udpStateActive ? 'text-emerald-400' : 'text-slate-400'}>
                {bridgeStatus.udpStateActive
                  ? '● Telemetría UDP :8890 Activa'
                  : '○ Sin telemetría en :8890'}
              </div>
              <div className={bridgeStatus.udpVideoActive ? 'text-emerald-400' : 'text-slate-400'}>
                {bridgeStatus.udpVideoActive
                  ? '● Video H.264 :11111 Activo'
                  : '○ Sin flujo de video :11111'}
              </div>
              <div className="text-slate-400">
                {nativePlatform ? 'Split Wi-Fi/4G: ' : 'Última resp: '}
                <span className="text-slate-200">
                  {nativePlatform
                    ? bridgeStatus.wifiNetworkBound
                      ? 'Wi-Fi Dron'
                      : 'Automático'
                    : bridgeStatus.lastCommandResponse || '—'}
                </span>
              </div>
            </div>
            {testResult && (
              <div className="pt-2 border-t border-slate-800 text-cyan-300 break-words">{testResult}</div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-800 bg-[#0B0E17] flex items-center justify-between gap-3">
          <button
            onClick={onClose}
            className="min-h-[40px] px-3.5 py-2 text-xs text-slate-300 hover:text-slate-100"
          >
            Cerrar
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                setTesting(true);
                const r = await onSendTestCommand('battery?');
                setTestResult(`battery? → ${r}`);
                setTesting(false);
              }}
              disabled={testing}
              className="min-h-[40px] px-3.5 py-2 text-xs font-medium bg-[#111827] border border-slate-700 text-slate-200 rounded-md hover:border-slate-500 disabled:opacity-50"
            >
              Probar battery?
            </button>
            <button
              onClick={handleConnect}
              disabled={testing}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              {testing
                ? 'Conectando...'
                : method === 'native' && nativePlatform
                ? 'Conectar Directo UDP'
                : 'Conectar y Enviar command'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
