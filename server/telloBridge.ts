import dgram from 'node:dgram';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { WebSocket } from 'ws';
import type { BridgeStatus, TelloTelemetry } from '../src/types/tello';

const DEFAULT_TELLO_IP = process.env.TELLO_IP || '192.168.10.1';
const TELLO_CMD_PORT = 8889;
const TELLO_STATE_PORT = 8890;
const TELLO_VIDEO_PORT = 11111;

export function parseTelloStateString(raw: string): Partial<TelloTelemetry> {
  const result: Partial<TelloTelemetry> = {};
  const pairs = raw.trim().split(';');
  for (const pair of pairs) {
    if (!pair.includes(':')) continue;
    const [k, v] = pair.split(':');
    const num = Number(v);
    if (Number.isNaN(num)) continue;
    switch (k) {
      case 'mid': result.mid = num; break;
      case 'x': result.x = num; break;
      case 'y': result.y = num; break;
      case 'z': result.z = num; break;
      case 'pitch': result.pitch = num; break;
      case 'roll': result.roll = num; break;
      case 'yaw': result.yaw = num; break;
      case 'vgx': result.vgx = num; break;
      case 'vgy': result.vgy = num; break;
      case 'vgz': result.vgz = num; break;
      case 'templ': result.templ = num; break;
      case 'temph': result.temph = num; break;
      case 'tof': result.tof = num; break;
      case 'h': result.h = num; break;
      case 'bat': result.bat = num; break;
      case 'baro': result.baro = num; break;
      case 'time': result.time = num; break;
      case 'agx': result.agx = num; break;
      case 'agy': result.agy = num; break;
      case 'agz': result.agz = num; break;
    }
  }
  return result;
}

export class TelloUdpBridge {
  private cmdSocket: dgram.Socket | null = null;
  private stateSocket: dgram.Socket | null = null;
  private videoSocket: dgram.Socket | null = null;
  private ffmpegProc: ChildProcessWithoutNullStreams | null = null;

  private uiClients = new Set<WebSocket>();
  private relayClient: WebSocket | null = null;

  private pendingCmdResolve: ((resp: string) => void) | null = null;
  private pendingCmdTimer: NodeJS.Timeout | null = null;
  private lastStateAt = 0;
  private lastVideoAt = 0;

  public status: BridgeStatus = {
    udpCommandReady: false,
    udpStateActive: false,
    udpVideoActive: false,
    externalRelayConnected: false,
    ffmpegAvailable: false,
    telloIp: DEFAULT_TELLO_IP,
    lastCommandResponse: null,
  };

  constructor() {
    this.initSockets();
  }

  public setTelloIp(ip: string) {
    if (ip.trim()) {
      this.status.telloIp = ip.trim();
      this.broadcast({ type: 'bridge_status', payload: this.status });
    }
  }

  private initSockets() {
    try {
      this.cmdSocket = dgram.createSocket('udp4');
      this.cmdSocket.on('error', (err) => {
        console.warn('[TelloBridge] Command socket warning:', err.message);
      });
      this.cmdSocket.on('message', (msg) => {
        const text = msg.toString('utf8').trim();
        this.status.lastCommandResponse = text;
        this.broadcast({ type: 'cmd_response', payload: text });
        if (this.pendingCmdResolve) {
          const res = this.pendingCmdResolve;
          this.pendingCmdResolve = null;
          if (this.pendingCmdTimer) clearTimeout(this.pendingCmdTimer);
          res(text);
        }
      });
      this.cmdSocket.bind(() => {
        this.status.udpCommandReady = true;
      });
    } catch (err) {
      console.warn('[TelloBridge] Could not open UDP command socket:', err);
    }

    try {
      this.stateSocket = dgram.createSocket('udp4');
      this.stateSocket.on('error', (err) => {
        console.warn('[TelloBridge] State socket warning (port 8890):', err.message);
      });
      this.stateSocket.on('message', (msg) => {
        this.lastStateAt = Date.now();
        this.status.udpStateActive = true;
        const parsed = parseTelloStateString(msg.toString('utf8'));
        this.broadcast({
          type: 'telemetry',
          payload: {
            ...parsed,
            connected: true,
            isFlying: (parsed.h ?? 0) > 5,
            lastUpdated: this.lastStateAt,
          },
        });
      });
      this.stateSocket.bind(TELLO_STATE_PORT, '0.0.0.0');
    } catch (err) {
      console.warn('[TelloBridge] Could not bind UDP state port 8890:', err);
    }

    try {
      this.videoSocket = dgram.createSocket('udp4');
      this.videoSocket.on('error', (err) => {
        console.warn('[TelloBridge] Video socket warning (port 11111):', err.message);
      });
      this.videoSocket.on('message', (chunk) => {
        this.lastVideoAt = Date.now();
        this.status.udpVideoActive = true;
        if (this.ffmpegProc && this.ffmpegProc.stdin.writable) {
          this.ffmpegProc.stdin.write(chunk);
        }
      });
      this.videoSocket.bind(TELLO_VIDEO_PORT, '0.0.0.0');
    } catch (err) {
      console.warn('[TelloBridge] Could not bind UDP video port 11111:', err);
    }

    setInterval(() => {
      const now = Date.now();
      const stateLive = now - this.lastStateAt < 2500;
      const videoLive = now - this.lastVideoAt < 2500;
      if (
        stateLive !== this.status.udpStateActive ||
        videoLive !== this.status.udpVideoActive
      ) {
        this.status.udpStateActive = stateLive;
        this.status.udpVideoActive = videoLive;
        this.broadcast({ type: 'bridge_status', payload: this.status });
      }
    }, 1000);
  }

  public startVideoDecoder() {
    if (this.ffmpegProc) return;
    try {
      const proc = spawn('ffmpeg', [
        '-loglevel', 'quiet',
        '-fflags', 'nobuffer',
        '-flags', 'low_delay',
        '-probesize', '32',
        '-analyzeduration', '0',
        '-f', 'h264',
        '-i', 'pipe:0',
        '-f', 'image2pipe',
        '-vcodec', 'mjpeg',
        '-q:v', '5',
        '-r', '24',
        'pipe:1',
      ]);

      this.status.ffmpegAvailable = true;
      this.ffmpegProc = proc;

      let buffer = Buffer.alloc(0);
      const SOI = Buffer.from([0xff, 0xd8]);
      const EOI = Buffer.from([0xff, 0xd9]);

      proc.stdout.on('data', (data: Buffer) => {
        buffer = Buffer.concat([buffer, data]);
        if (buffer.length > 2_000_000) {
          buffer = buffer.subarray(buffer.length - 512_000);
        }
        while (true) {
          const start = buffer.indexOf(SOI);
          if (start === -1) {
            buffer = Buffer.alloc(0);
            break;
          }
          const end = buffer.indexOf(EOI, start + 2);
          if (end === -1) {
            if (start > 0) buffer = buffer.subarray(start);
            break;
          }
          const frame = buffer.subarray(start, end + 2);
          buffer = buffer.subarray(end + 2);
          this.broadcast({
            type: 'video_frame',
            payload: frame.toString('base64'),
          });
        }
      });

      proc.on('error', () => {
        this.status.ffmpegAvailable = false;
        this.ffmpegProc = null;
      });

      proc.on('close', () => {
        this.ffmpegProc = null;
      });
    } catch {
      this.status.ffmpegAvailable = false;
    }
  }

  public registerUiClient(ws: WebSocket) {
    this.uiClients.add(ws);
    ws.send(JSON.stringify({ type: 'bridge_status', payload: this.status }));
    ws.on('close', () => {
      this.uiClients.delete(ws);
    });
    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'send_command' && typeof msg.command === 'string') {
          await this.sendCommand(msg.command, Boolean(msg.fireAndForget));
        } else if (msg.type === 'set_tello_ip' && typeof msg.ip === 'string') {
          this.setTelloIp(msg.ip);
        }
      } catch {
        // Ignore malformed messages
      }
    });
  }

  public registerRelayClient(ws: WebSocket) {
    this.relayClient = ws;
    this.status.externalRelayConnected = true;
    this.broadcast({ type: 'bridge_status', payload: this.status });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'telemetry_raw' && typeof msg.raw === 'string') {
          this.lastStateAt = Date.now();
          this.status.udpStateActive = true;
          const parsed = parseTelloStateString(msg.raw);
          this.broadcast({
            type: 'telemetry',
            payload: {
              ...parsed,
              connected: true,
              isFlying: (parsed.h ?? 0) > 5,
              lastUpdated: this.lastStateAt,
            },
          });
        } else if (msg.type === 'cmd_response') {
          this.status.lastCommandResponse = String(msg.payload);
          this.broadcast({ type: 'cmd_response', payload: this.status.lastCommandResponse });
          if (this.pendingCmdResolve) {
            const res = this.pendingCmdResolve;
            this.pendingCmdResolve = null;
            if (this.pendingCmdTimer) clearTimeout(this.pendingCmdTimer);
            res(this.status.lastCommandResponse);
          }
        } else if (msg.type === 'video_frame') {
          this.lastVideoAt = Date.now();
          this.status.udpVideoActive = true;
          this.broadcast({ type: 'video_frame', payload: msg.payload });
        }
      } catch {
        // ignore
      }
    });

    ws.on('close', () => {
      if (this.relayClient === ws) {
        this.relayClient = null;
        this.status.externalRelayConnected = false;
        this.broadcast({ type: 'bridge_status', payload: this.status });
      }
    });
  }

  public broadcast(event: { type: string; payload: unknown }) {
    const serialized = JSON.stringify(event);
    for (const client of this.uiClients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  }

  public async sendCommand(command: string, fireAndForget = false): Promise<{ ok: boolean; response: string }> {
    const clean = command.trim();
    if (!clean) return { ok: false, response: 'empty command' };

    if (clean === 'streamon') {
      this.startVideoDecoder();
    }

    if (this.relayClient && this.relayClient.readyState === WebSocket.OPEN) {
      this.relayClient.send(JSON.stringify({ type: 'send_command', command: clean }));
      if (fireAndForget || clean.startsWith('rc ')) {
        return { ok: true, response: 'relayed' };
      }
      return await new Promise((resolve) => {
        this.pendingCmdResolve = (resp) => resolve({ ok: resp !== 'error', response: resp });
        this.pendingCmdTimer = setTimeout(() => {
          this.pendingCmdResolve = null;
          resolve({ ok: false, response: 'timeout (relay)' });
        }, 4500);
      });
    }

    if (!this.cmdSocket || !this.status.udpCommandReady) {
      return { ok: false, response: 'Socket UDP no disponible' };
    }

    const targetIp = this.status.telloIp;
    return await new Promise((resolve) => {
      const payload = Buffer.from(clean, 'utf8');
      this.cmdSocket!.send(payload, 0, payload.length, TELLO_CMD_PORT, targetIp, (err) => {
        if (err) {
          resolve({ ok: false, response: `UDP error: ${err.message}` });
          return;
        }
        if (fireAndForget || clean.startsWith('rc ')) {
          resolve({ ok: true, response: 'sent' });
          return;
        }
        this.pendingCmdResolve = (resp) => resolve({ ok: resp !== 'error', response: resp });
        this.pendingCmdTimer = setTimeout(() => {
          this.pendingCmdResolve = null;
          resolve({
            ok: false,
            response: `Sin respuesta UDP de ${targetIp}:8889`,
          });
        }, 3000);
      });
    });
  }
}

export function generateLocalBridgeScript(): string {
  return `#!/usr/bin/env node
/**
 * TelloAero — Puente Local UDP <-> WebSocket (CERO dependencias externas)
 * Solo requiere Node.js 18+ (NO necesitas npm install, funciona sin internet).
 * Opcional: ffmpeg en el PATH para decodificar el video H.264 del Tello a color en vivo.
 *
 * Uso (Celular Android sin laptop):
 *   1. Conecta tu celular al Wi-Fi del dron: TELLO-XXXXXX
 *   2. En Termux ejecuta: node ~/storage/downloads/tello-bridge.mjs
 *   3. En la web TelloAero, pulsa "Vincular Tello" -> "Conectar y Enviar command"
 */
import http from 'node:http';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { spawn } from 'node:child_process';

const WS_PORT = Number(process.env.TELLO_BRIDGE_PORT || 8765);
let telloIp = process.env.TELLO_IP || '192.168.10.1';

const clients = new Set();
const cmdSock = dgram.createSocket('udp4');
const stateSock = dgram.createSocket('udp4');
const videoSock = dgram.createSocket('udp4');

let ffmpeg = null;
let ffmpegAvailable = false;
let lastStateAt = 0;
let lastVideoAt = 0;
let lastCmdResp = null;

function parseState(raw) {
  const out = {};
  for (const pair of raw.trim().split(';')) {
    const idx = pair.indexOf(':');
    if (idx === -1) continue;
    const k = pair.slice(0, idx);
    const v = Number(pair.slice(idx + 1));
    if (!Number.isNaN(v)) out[k] = v;
  }
  return out;
}

function sendWsText(socket, obj) {
  if (socket.destroyed || !socket.writable) return;
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function broadcast(obj) {
  for (const sock of clients) sendWsText(sock, obj);
}

function broadcastStatus() {
  const now = Date.now();
  broadcast({
    type: 'bridge_status',
    payload: {
      udpCommandReady: true,
      udpStateActive: now - lastStateAt < 2500,
      udpVideoActive: now - lastVideoAt < 2500,
      externalRelayConnected: true,
      ffmpegAvailable,
      telloIp,
      lastCommandResponse: lastCmdResp,
    },
  });
}

function ensureFfmpeg() {
  if (ffmpeg) return;
  try {
    ffmpeg = spawn('ffmpeg', [
      '-loglevel', 'quiet', '-fflags', 'nobuffer', '-flags', 'low_delay',
      '-probesize', '32', '-analyzeduration', '0',
      '-f', 'h264', '-i', 'pipe:0',
      '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '5', '-r', '24', 'pipe:1'
    ]);
    ffmpegAvailable = true;
    let buf = Buffer.alloc(0);
    const SOI = Buffer.from([0xff, 0xd8]);
    const EOI = Buffer.from([0xff, 0xd9]);
    ffmpeg.stdout.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > 2_000_000) {
        buf = buf.subarray(buf.length - 512_000);
      }
      while (true) {
        const s = buf.indexOf(SOI);
        if (s === -1) { buf = Buffer.alloc(0); break; }
        const e = buf.indexOf(EOI, s + 2);
        if (e === -1) { if (s > 0) buf = buf.subarray(s); break; }
        const frame = buf.subarray(s, e + 2);
        buf = buf.subarray(e + 2);
        broadcast({ type: 'video_frame', payload: frame.toString('base64') });
      }
    });
    ffmpeg.on('error', () => {
      ffmpegAvailable = false;
      ffmpeg = null;
      console.log('[Video] ffmpeg no está instalado; telemetría y control siguen activos.');
    });
  } catch {
    ffmpeg = null;
  }
}

cmdSock.on('message', (msg) => {
  const resp = msg.toString('utf8').trim();
  lastCmdResp = resp;
  console.log('[Tello <-]', resp);
  broadcast({ type: 'cmd_response', payload: resp });
  broadcastStatus();
});
cmdSock.bind();

stateSock.on('message', (msg) => {
  lastStateAt = Date.now();
  const parsed = parseState(msg.toString('utf8'));
  broadcast({
    type: 'telemetry',
    payload: {
      ...parsed,
      connected: true,
      isFlying: (parsed.h ?? 0) > 5,
      lastUpdated: lastStateAt,
    },
  });
});
stateSock.bind(8890, '0.0.0.0');

videoSock.on('message', (chunk) => {
  lastVideoAt = Date.now();
  if (ffmpeg && ffmpeg.stdin.writable) ffmpeg.stdin.write(chunk);
});
videoSock.bind(11111, '0.0.0.0');

setInterval(broadcastStatus, 1000);

function handleClientMsg(rawText) {
  try {
    const msg = JSON.parse(rawText);
    if (msg.type === 'set_tello_ip' && typeof msg.ip === 'string' && msg.ip.trim()) {
      telloIp = msg.ip.trim();
      console.log('[Config] IP objetivo del Tello:', telloIp);
      broadcastStatus();
    } else if (msg.type === 'send_command' && typeof msg.command === 'string') {
      const cmd = msg.command.trim();
      if (!cmd) return;
      if (!cmd.startsWith('rc ')) console.log('[Tello ->]', cmd);
      if (cmd === 'streamon') ensureFfmpeg();
      cmdSock.send(Buffer.from(cmd, 'utf8'), 8889, telloIp);
    }
  } catch {}
}

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('TelloAero Local Bridge activo en ws://127.0.0.1:' + WS_PORT);
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\\r\\n' +
    'Upgrade: websocket\\r\\n' +
    'Connection: Upgrade\\r\\n' +
    'Sec-WebSocket-Accept: ' + accept + '\\r\\n\\r\\n'
  );

  clients.add(socket);
  console.log('[WebSocket] Navegador TelloAero conectado.');
  broadcastStatus();

  let rxBuf = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    rxBuf = Buffer.concat([rxBuf, chunk]);
    while (rxBuf.length >= 2) {
      const opcode = rxBuf[0] & 0x0f;
      const masked = (rxBuf[1] & 0x80) !== 0;
      let payloadLen = rxBuf[1] & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (rxBuf.length < 4) return;
        payloadLen = rxBuf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (rxBuf.length < 10) return;
        payloadLen = Number(rxBuf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (rxBuf.length < offset + maskLen + payloadLen) return;

      let payload = rxBuf.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const mask = rxBuf.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(payloadLen);
        for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ mask[i % 4];
        payload = unmasked;
      }
      rxBuf = rxBuf.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x08) { socket.end(); return; }
      if (opcode === 0x09) { socket.write(Buffer.from([0x8a, 0x00])); continue; }
      if (opcode === 0x01) handleClientMsg(payload.toString('utf8'));
    }
  });

  socket.on('close', () => clients.delete(socket));
  socket.on('error', () => clients.delete(socket));
});

server.listen(WS_PORT, '127.0.0.1', () => {
  console.log('====================================================');
  console.log(' TelloAero Puente Local escuchando en ws://127.0.0.1:' + WS_PORT);
  console.log(' Dron objetivo UDP: ' + telloIp + ':8889 (Estado :8890, Video :11111)');
  console.log('====================================================');
});
`;
}
