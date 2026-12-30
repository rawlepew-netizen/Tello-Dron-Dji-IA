import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { BridgeStatus, TelloTelemetry } from '../types/tello';

export interface TelloUdpPluginInterface {
  connect(options: { telloIp: string }): Promise<BridgeStatus & { ok: boolean }>;
  disconnect(): Promise<BridgeStatus & { ok: boolean }>;
  setTelloIp(options: { ip: string }): Promise<BridgeStatus>;
  getStatus(): Promise<BridgeStatus>;
  sendCommand(options: {
    command: string;
    fireAndForget?: boolean;
  }): Promise<{ ok: boolean; response: string }>;
  saveMediaToGallery(options: {
    base64: string;
    filename: string;
    mimeType: string;
    kind: 'video' | 'panorama';
  }): Promise<{ ok: boolean; uri: string; filename: string }>;
  addListener(
    eventName: 'telemetryRaw',
    listenerFunc: (data: { raw: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'cmdResponse',
    listenerFunc: (data: { payload: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'videoFrame',
    listenerFunc: (data: { data: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'bridgeStatus',
    listenerFunc: (data: BridgeStatus) => void
  ): Promise<PluginListenerHandle>;
}

export const TelloNativeUdp = registerPlugin<TelloUdpPluginInterface>('TelloUdp');

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function parseNativeTelloState(raw: string): Partial<TelloTelemetry> {
  const result: Partial<TelloTelemetry> = {};
  for (const pair of raw.trim().split(';')) {
    const idx = pair.indexOf(':');
    if (idx === -1) continue;
    const k = pair.slice(0, idx);
    const v = Number(pair.slice(idx + 1));
    if (Number.isNaN(v)) continue;
    switch (k) {
      case 'mid': result.mid = v; break;
      case 'x': result.x = v; break;
      case 'y': result.y = v; break;
      case 'z': result.z = v; break;
      case 'pitch': result.pitch = v; break;
      case 'roll': result.roll = v; break;
      case 'yaw': result.yaw = v; break;
      case 'vgx': result.vgx = v; break;
      case 'vgy': result.vgy = v; break;
      case 'vgz': result.vgz = v; break;
      case 'templ': result.templ = v; break;
      case 'temph': result.temph = v; break;
      case 'tof': result.tof = v; break;
      case 'h': result.h = v; break;
      case 'bat': result.bat = v; break;
      case 'baro': result.baro = v; break;
      case 'time': result.time = v; break;
      case 'agx': result.agx = v; break;
      case 'agy': result.agy = v; break;
      case 'agz': result.agz = v; break;
    }
  }
  return result;
}
