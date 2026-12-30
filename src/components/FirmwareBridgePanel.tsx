import React, { useEffect, useState } from 'react';
import { Cpu, Download, Copy, Check, Wifi, Send, Terminal } from 'lucide-react';
import type { BridgeStatus } from '../types/tello';
import { apiUrl, hasConfiguredRemoteApi } from '../utils/apiConfig';

interface FirmwareBridgePanelProps {
  bridgeStatus: BridgeStatus;
  onExecuteSdkCommand: (cmd: string) => Promise<string>;
}

export const FirmwareBridgePanel: React.FC<FirmwareBridgePanelProps> = ({
  bridgeStatus,
  onExecuteSdkCommand,
}) => {
  const [bridgeScript, setBridgeScript] = useState<string>('');
  const [copied, setCopied] = useState(false);

  // Station AP configuration (for Tello EDU / updated Tello firmware)
  const [apSsid, setApSsid] = useState('');
  const [apPass, setApPass] = useState('');
  const [apResponse, setApResponse] = useState<string | null>(null);

  // Video tuning
  const [bitrate, setBitrate] = useState('3');
  const [fps, setFps] = useState('high');
  const [resolution, setResolution] = useState('high');

  // Hardware & Firmware AI Advisor
  const [droneVariant, setDroneVariant] = useState('DJI Ryze Tello (Estándar)');
  const [question, setQuestion] = useState(
    '¿Cómo puedo conectar mi Tello a mi router Wi-Fi para usar Gemini AI sin perder internet?'
  );
  const [advisorAnswer, setAdvisorAnswer] = useState<string | null>(null);
  const [advisorLoading, setAdvisorLoading] = useState(false);

  useEffect(() => {
    fetch(apiUrl('/api/bridge/script'))
      .then((r) => r.text())
      .then(setBridgeScript)
      .catch(() => {});
  }, []);

  const handleCopyScript = async () => {
    if (!bridgeScript) return;
    await navigator.clipboard.writeText(bridgeScript);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadScript = () => {
    if (!bridgeScript) return;
    const blob = new Blob([bridgeScript], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tello-bridge.mjs';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConfigureAp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apSsid.trim()) return;
    const cmd = apPass.trim() ? `ap ${apSsid.trim()} ${apPass.trim()}` : `ap ${apSsid.trim()}`;
    const resp = await onExecuteSdkCommand(cmd);
    setApResponse(`Enviado "${cmd}" → Respuesta: ${resp}`);
  };

  const handleApplyVideoTuning = async () => {
    const r1 = await onExecuteSdkCommand(`setbitrate ${bitrate}`);
    const r2 = await onExecuteSdkCommand(`setfps ${fps}`);
    const r3 = await onExecuteSdkCommand(`setresolution ${resolution}`);
    setApResponse(`Video ajustado → bitrate:${r1} · fps:${r2} · res:${r3}`);
  };

  const handleAskAdvisor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setAdvisorLoading(true);
    try {
      if (!hasConfiguredRemoteApi()) {
        setAdvisorAnswer(
          'Para consultar el asesor Gemini en la APK, agrega la URL de tu propio servidor en Vincular Tello → APK Nativa.'
        );
        return;
      }
      const resp = await fetch(apiUrl('/api/ai/firmware-advisor'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, droneVariant }),
      });
      const data = await resp.json();
      setAdvisorAnswer(data.answer || data.error || 'Sin respuesta');
    } catch {
      setAdvisorAnswer('No se pudo conectar con el asesor técnico.');
    } finally {
      setAdvisorLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Architecture Reality Section */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-6">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4 mb-5">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Arquitectura de Firmware e Inteligencia Artificial para DJI Tello
            </h2>
            <p className="text-xs text-slate-400 mt-1 max-w-3xl">
              Diagnóstico técnico real sobre modificación de firmware en drones Ryze Tello descontinuados
              y las tres rutas viables para dotarlos de visión e inteligencia artificial moderna.
            </p>
          </div>
          <Cpu className="w-5 h-5 text-cyan-400 shrink-0" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="bg-[#0B0E17] border border-slate-800 rounded-md p-4 space-y-2">
            <div className="text-xs font-mono text-amber-400">01. REALIDAD DEL FIRMWARE</div>
            <h3 className="text-sm font-semibold text-slate-100">
              Chip Movidius Myriad 2 Cifrado
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              El DJI Tello estándar y Tello EDU integran un VPU Intel Movidius Myriad 2 con bootloader
              firmado criptográficamente (.bin). No es posible flashear un firmware custom con redes
              neuronales pesadas directamente dentro de la memoria interna del dron.
            </p>
          </div>

          <div className="bg-[#0B0E17] border border-slate-800 rounded-md p-4 space-y-2">
            <div className="text-xs font-mono text-cyan-400">02. SOLUCIÓN OFFBOARD AI</div>
            <h3 className="text-sm font-semibold text-slate-100">
              Puente Wi-Fi + Visión Gemini en Tiempo Real
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              La APK nativa Android (Capacitor + UDP/MediaCodec) se conecta directo al Tello sin Termux ni PC. El dron
              envía video H.264 (UDP 11111) y telemetría (UDP 8890), y la IA retorna comandos SDK 2.0
              (UDP 8889) en paralelo usando tus datos móviles 4G/5G.
            </p>
          </div>

          <div className="bg-[#0B0E17] border border-slate-800 rounded-md p-4 space-y-2">
            <div className="text-xs font-mono text-emerald-400">03. MOD HARDWARE LIGERO</div>
            <h3 className="text-sm font-semibold text-slate-100">
              Modo AP / Carga ESP32-CAM o RoboMaster TT
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              En Tello EDU puedes activar el modo Station (<span className="font-mono text-slate-200">ap ssid pass</span>)
              para que el dron use el hotspot de tu celular con datos 4G/5G. Para autonomía sin equipo externo, el chasis
              soporta hasta 18g extra (ESP32-CAM o placa Open-Source del kit RoboMaster TT).
            </p>
          </div>
        </div>
      </div>

      {/* Two columns: Hardware SDK Configurator + Local UDP Bridge Script */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* SDK Hardware Configurator */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="font-display text-base font-semibold text-slate-100">
              Configuración EEPROM y Video SDK
            </h3>
            <Wifi className="w-4 h-4 text-cyan-400" />
          </div>

          <form onSubmit={handleConfigureAp} className="space-y-3">
            <div className="text-xs font-medium text-slate-300">
              Modo Router Wi-Fi (Tello EDU / SDK 2.0+)
            </div>
            <p className="text-[11px] text-slate-400">
              Conecta el dron a tu router Wi-Fi para mantener conexión simultánea a Internet (Gemini IA)
              y al dron. Tras enviar, el Tello se reiniciará conectado a tu red.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={apSsid}
                onChange={(e) => setApSsid(e.target.value)}
                placeholder="Nombre Wi-Fi (SSID)"
                className="bg-[#07090E] border border-slate-800 rounded px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
              />
              <input
                type="password"
                value={apPass}
                onChange={(e) => setApPass(e.target.value)}
                placeholder="Contraseña Wi-Fi"
                className="bg-[#07090E] border border-slate-800 rounded px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2 text-xs font-semibold bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 rounded hover:bg-cyan-500/25 transition-colors"
            >
              Enviar Comando «ap ssid pass» al Dron
            </button>
          </form>

          <div className="border-t border-slate-800 pt-4 space-y-3">
            <div className="text-xs font-medium text-slate-300">
              Ajuste de Flujo de Cámara (Mejora precisión IA)
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Bitrate</label>
                <select
                  value={bitrate}
                  onChange={(e) => setBitrate(e.target.value)}
                  className="w-full bg-[#07090E] border border-slate-800 rounded px-2 py-1.5 text-xs text-slate-200"
                >
                  <option value="0">Auto</option>
                  <option value="2">2 Mbps</option>
                  <option value="3">3 Mbps</option>
                  <option value="4">4 Mbps</option>
                  <option value="5">5 Mbps</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">FPS</label>
                <select
                  value={fps}
                  onChange={(e) => setFps(e.target.value)}
                  className="w-full bg-[#07090E] border border-slate-800 rounded px-2 py-1.5 text-xs text-slate-200"
                >
                  <option value="low">Low (5)</option>
                  <option value="middle">Mid (15)</option>
                  <option value="high">High (30)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Resolución</label>
                <select
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value)}
                  className="w-full bg-[#07090E] border border-slate-800 rounded px-2 py-1.5 text-xs text-slate-200"
                >
                  <option value="low">480p</option>
                  <option value="high">720p HD</option>
                </select>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleApplyVideoTuning}
                className="flex-1 py-2 text-xs font-medium bg-[#0B0E17] border border-slate-700 hover:border-slate-500 text-slate-200 rounded transition-colors"
              >
                Aplicar Parámetros de Video
              </button>
              <button
                onClick={async () => {
                  const r = await onExecuteSdkCommand('mon');
                  setApResponse(`Mission Pads (mon) → ${r}`);
                }}
                className="px-3 py-2 text-xs font-medium bg-[#0B0E17] border border-slate-700 hover:border-slate-500 text-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
              >
                Activar Pads (mon)
              </button>
            </div>
          </div>

          {apResponse && (
            <div className="p-2.5 bg-[#07090E] border border-slate-800 rounded text-xs font-mono text-cyan-300">
              {apResponse}
            </div>
          )}
        </div>

        {/* Local Bridge Downloader */}
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-100">
                Puente Local UDP ↔ WebSocket (tello-bridge.mjs)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Estado del puente: {bridgeStatus.externalRelayConnected ? 'Relay externo conectado' : bridgeStatus.udpStateActive ? 'UDP local activo' : 'En espera de conexión'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleCopyScript}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0B0E17] border border-slate-700 hover:border-slate-500 text-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copiado' : 'Copiar'}
              </button>
              <button
                onClick={handleDownloadScript}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar .mjs
              </button>
            </div>
          </div>

          <div className="text-xs text-slate-300 space-y-1">
            <div>
              1. Conecta tu celular al Wi-Fi <span className="font-mono text-cyan-300">TELLO-XXXXXX</span> (no necesitas laptop ni internet para el puente).
            </div>
            <div>
              2. Descarga el script (0 dependencias) y ejecútalo en Android Termux con{' '}
              <span className="font-mono text-cyan-300">node ~/storage/downloads/tello-bridge.mjs</span>; luego pulsa <strong className="text-slate-100">Vincular Tello</strong> arriba.
            </div>
          </div>

          <pre className="bg-[#07090E] border border-slate-800 rounded-md p-3 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-56">
            {bridgeScript || 'Cargando script del puente local...'}
          </pre>
        </div>
      </div>

      {/* Interactive Gemini Hardware & Firmware Mod Advisor */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-100">
              Asesor Técnico de Modificación y Rescate Tello
            </h3>
            <p className="text-xs text-slate-400">
              Consulta dudas sobre baterías antiguas, hardware ESP32, puertos UART o comandos SDK.
            </p>
          </div>
          <Terminal className="w-4 h-4 text-cyan-400" />
        </div>

        <form onSubmit={handleAskAdvisor} className="flex flex-col sm:flex-row gap-3">
          <select
            value={droneVariant}
            onChange={(e) => setDroneVariant(e.target.value)}
            className="bg-[#07090E] border border-slate-800 rounded-md px-3 py-2 text-xs text-slate-200 sm:w-56"
          >
            <option>DJI Ryze Tello (Estándar)</option>
            <option>Tello EDU (SDK 2.0)</option>
            <option>RoboMaster TT (Tello Talent + ESP32)</option>
            <option>Tello Iron Man Edition</option>
          </select>
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="flex-1 bg-[#07090E] border border-slate-800 rounded-md px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
            placeholder="Pregunta sobre firmware, ESP32-CAM, baterías o SDK..."
          />
          <button
            type="submit"
            disabled={advisorLoading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 rounded-md hover:bg-cyan-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            {advisorLoading ? 'Consultando...' : 'Consultar'}
          </button>
        </form>

        {advisorAnswer && (
          <div className="bg-[#07090E] border border-slate-800 rounded-md p-4 text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
            {advisorAnswer}
          </div>
        )}
      </div>
    </div>
  );
};
