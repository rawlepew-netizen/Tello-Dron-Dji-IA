export type LinkMode = 'simulator' | 'tello-udp';

export type CinematicShotMode =
  | 'none'
  | 'tracking'
  | 'orbit'
  | 'dronie'
  | 'crane'
  | 'helix'
  | 'boomerang'
  | 'panorama360';

export interface RecordedClip {
  id: string;
  url: string;
  blob?: Blob;
  filename: string;
  durationSec: number;
  mode: CinematicShotMode;
  createdAt: string;
  kind?: 'video' | 'panorama';
}

export interface TelloTelemetry {
  mid: number;
  x: number;
  y: number;
  z: number;
  pitch: number;
  roll: number;
  yaw: number;
  vgx: number;
  vgy: number;
  vgz: number;
  templ: number;
  temph: number;
  tof: number;
  h: number;
  bat: number;
  baro: number;
  time: number;
  agx: number;
  agy: number;
  agz: number;
  wifiSnr?: number;
  speedSetting: number;
  isFlying: boolean;
  connected: boolean;
  lastUpdated: number;
}

export interface BoundingBox {
  ymin: number; // 0..1000
  xmin: number; // 0..1000
  ymax: number; // 0..1000
  xmax: number; // 0..1000
}

export interface DetectedFace {
  id: string;
  label: string;
  confidence: number;
  box: BoundingBox;
  facingCamera: boolean;
  estimatedDistanceCm: number;
}

export interface DetectedObstacle {
  label: string;
  severity: 'low' | 'medium' | 'high';
  box: BoundingBox;
}

export interface RcVector {
  lr: number; // -100..100 (left/right)
  fb: number; // -100..100 (forward/backward)
  ud: number; // -100..100 (up/down)
  yaw: number; // -100..100 (ccw/cw)
}

export interface AiVisionAnalysis {
  timestamp: number;
  faces: DetectedFace[];
  obstacles: DetectedObstacle[];
  sceneSummary: string;
  navigationDecision: {
    sdkCommand: string;
    rcVector: RcVector;
    reason: string;
    safetyHold: boolean;
  };
  latencyMs: number;
}

export interface MissionStep {
  id: string;
  command: string;
  description: string;
  waitMs: number;
  aiCheck?: boolean;
  status: 'pending' | 'running' | 'done' | 'error';
}

export interface SdkLogEntry {
  id: string;
  timestamp: string;
  direction: 'tx' | 'rx' | 'ai' | 'sys';
  message: string;
}

export interface TelemetryPoint {
  t: number;
  h: number;
  bat: number;
  tof: number;
  speed: number;
}

export interface BridgeStatus {
  udpCommandReady: boolean;
  udpStateActive: boolean;
  udpVideoActive: boolean;
  externalRelayConnected: boolean;
  ffmpegAvailable: boolean;
  wifiNetworkBound?: boolean;
  telloIp: string;
  lastCommandResponse: string | null;
}
