import type { BoundingBox, DetectedFace, RcVector, TelloTelemetry } from '../types/tello';

export interface SimObstacle {
  id: string;
  label: string;
  x: number; // cm (right+)
  z: number; // cm (forward+)
  width: number;
  height: number;
  color: string;
}

export interface SimPerson {
  id: string;
  name: string;
  baseX: number;
  baseZ: number;
  x: number;
  z: number;
  height: number;
  shirtColor: string;
  skinColor: string;
  hairColor: string;
  phase: number;
}

export interface SimWorldState {
  x: number; // cm
  y: number; // altitude cm
  z: number; // forward cm
  yaw: number; // degrees (-180..180, 0 = +Z)
  pitch: number; // degrees
  roll: number; // degrees
  vx: number;
  vy: number;
  vz: number;
  bat: number;
  temp: number;
  flightTimeSec: number;
  isFlying: boolean;
  speedSetting: number; // cm/s
  flipAnim: { dir: string; progress: number } | null;
  obstacles: SimObstacle[];
  people: SimPerson[];
}

export function createInitialSimWorld(): SimWorldState {
  return {
    x: 0,
    y: 0,
    z: -120,
    yaw: 0,
    pitch: 0,
    roll: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    bat: 94,
    temp: 38,
    flightTimeSec: 0,
    isFlying: false,
    speedSetting: 50,
    flipAnim: null,
    obstacles: [
      { id: 'col-1', label: 'Columna Izquierda', x: -240, z: 260, width: 75, height: 260, color: '#334155' },
      { id: 'col-2', label: 'Columna Derecha', x: 250, z: 340, width: 75, height: 260, color: '#334155' },
      { id: 'crate-1', label: 'Caja Técnica', x: -130, z: 480, width: 110, height: 95, color: '#475569' },
      { id: 'wall-n', label: 'Muro Norte', x: 0, z: 760, width: 1100, height: 300, color: '#1e293b' },
    ],
    people: [
      {
        id: 'persona-1',
        name: 'Operador A',
        baseX: 35,
        baseZ: 185,
        x: 35,
        z: 185,
        height: 172,
        shirtColor: '#0e7490',
        skinColor: '#e8be9e',
        hairColor: '#1e293b',
        phase: 0,
      },
      {
        id: 'persona-2',
        name: 'Operador B',
        baseX: -165,
        baseZ: 330,
        x: -165,
        z: 330,
        height: 168,
        shirtColor: '#b45309',
        skinColor: '#d9a482',
        hairColor: '#292524',
        phase: 2.1,
      },
    ],
  };
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function normalizeAngle(deg: number) {
  return ((deg + 180) % 360 + 360) % 360 - 180;
}

export function stepSimWorld(world: SimWorldState, rc: RcVector, dtSec: number): void {
  const dt = Math.min(dtSec, 0.1);

  const nowSec = performance.now() / 1000;
  for (const p of world.people) {
    p.x = p.baseX + Math.sin(nowSec * 0.55 + p.phase) * 45;
    p.z = p.baseZ + Math.cos(nowSec * 0.35 + p.phase) * 20;
  }

  if (world.flipAnim) {
    world.flipAnim.progress += dt * 2.2;
    if (world.flipAnim.progress >= 1) {
      world.flipAnim = null;
    }
  }

  if (world.isFlying) {
    world.flightTimeSec += dt;
    world.bat = Math.max(0, world.bat - dt * 0.14);
    world.temp = Math.min(72, world.temp + dt * 0.18);

    const maxSpeed = world.speedSetting * 1.6;
    const yawRate = 95;

    world.yaw = normalizeAngle(world.yaw + (rc.yaw / 100) * yawRate * dt);

    const rad = (world.yaw * Math.PI) / 180;
    const localFb = (rc.fb / 100) * maxSpeed;
    const localLr = (rc.lr / 100) * maxSpeed;

    const targetVx = Math.sin(rad) * localFb + Math.cos(rad) * localLr;
    const targetVz = Math.cos(rad) * localFb - Math.sin(rad) * localLr;
    const targetVy = (rc.ud / 100) * (maxSpeed * 0.8);

    world.vx += (targetVx - world.vx) * Math.min(1, dt * 8);
    world.vz += (targetVz - world.vz) * Math.min(1, dt * 8);
    world.vy += (targetVy - world.vy) * Math.min(1, dt * 8);

    const nextX = clamp(world.x + world.vx * dt, -520, 520);
    const nextZ = clamp(world.z + world.vz * dt, -420, 680);
    const nextY = clamp(world.y + world.vy * dt, 20, 950);

    let blocked = false;
    for (const obs of world.obstacles) {
      if (obs.id === 'wall-n') continue;
      if (
        Math.abs(nextX - obs.x) < obs.width / 2 + 24 &&
        Math.abs(nextZ - obs.z) < obs.width / 2 + 24 &&
        nextY < obs.height + 15
      ) {
        blocked = true;
        break;
      }
    }

    if (!blocked) {
      world.x = nextX;
      world.z = nextZ;
    } else {
      world.vx = 0;
      world.vz = 0;
    }
    world.y = nextY;

    const targetPitch = -(rc.fb / 100) * 14;
    const targetRoll = (rc.lr / 100) * 14;
    world.pitch += (targetPitch - world.pitch) * Math.min(1, dt * 10);
    world.roll += (targetRoll - world.roll) * Math.min(1, dt * 10);
  } else {
    world.vx = 0;
    world.vy = 0;
    world.vz = 0;
    world.y = Math.max(0, world.y - dt * 120);
    world.pitch += (0 - world.pitch) * Math.min(1, dt * 10);
    world.roll += (0 - world.roll) * Math.min(1, dt * 10);
    world.temp = Math.max(32, world.temp - dt * 0.08);
  }
}

export function computeSimTofCm(world: SimWorldState): number {
  const rad = (world.yaw * Math.PI) / 180;
  const dirX = Math.sin(rad);
  const dirZ = Math.cos(rad);
  let minDist = Math.max(15, Math.round(world.y));

  for (let d = 20; d <= 500; d += 15) {
    const px = world.x + dirX * d;
    const pz = world.z + dirZ * d;
    for (const obs of world.obstacles) {
      if (
        Math.abs(px - obs.x) < obs.width / 2 + 12 &&
        Math.abs(pz - obs.z) < (obs.id === 'wall-n' ? 20 : obs.width / 2 + 12) &&
        world.y < obs.height
      ) {
        minDist = Math.min(minDist, d);
      }
    }
    for (const p of world.people) {
      if (Math.hypot(px - p.x, pz - p.z) < 28 && world.y < p.height) {
        minDist = Math.min(minDist, d);
      }
    }
  }
  return Math.round(minDist);
}

export function applySimSdkCommand(
  world: SimWorldState,
  rawCmd: string
): { ok: boolean; response: string } {
  const parts = rawCmd.trim().toLowerCase().split(/\s+/);
  const cmd = parts[0];
  const arg1 = Number(parts[1]);

  if (!cmd) return { ok: false, response: 'error' };

  switch (cmd) {
    case 'command':
    case 'streamon':
    case 'streamoff':
    case 'mon':
    case 'moff':
      return { ok: true, response: 'ok' };
    case 'sdk?':
      return { ok: true, response: '20' };
    case 'sn?':
      return { ok: true, response: '0TQDFC8SIM001' };
    case 'battery?':
      return { ok: true, response: String(Math.round(world.bat)) };
    case 'speed?':
      return { ok: true, response: String(world.speedSetting) };
    case 'wifi?':
      return { ok: true, response: '90' };
    case 'temp?':
      return { ok: true, response: `${Math.round(world.temp)}~${Math.round(world.temp + 2)}C` };
    case 'height?':
      return { ok: true, response: `${Math.round(world.y)}dm` };
    case 'tof?':
      return { ok: true, response: `${computeSimTofCm(world)}mm` };
    case 'time?':
      return { ok: true, response: `${Math.round(world.flightTimeSec)}s` };
    case 'takeoff':
      if (world.bat < 10) return { ok: false, response: 'error low battery' };
      world.isFlying = true;
      world.y = Math.max(world.y, 95);
      return { ok: true, response: 'ok' };
    case 'land':
      world.isFlying = false;
      world.y = 0;
      return { ok: true, response: 'ok' };
    case 'emergency':
      world.isFlying = false;
      world.y = 0;
      world.vx = 0;
      world.vy = 0;
      world.vz = 0;
      return { ok: true, response: 'ok' };
    case 'stop':
    case 'hover':
      world.vx = 0;
      world.vy = 0;
      world.vz = 0;
      return { ok: true, response: 'ok' };
    case 'speed':
      if (!Number.isFinite(arg1) || arg1 < 10 || arg1 > 100) {
        return { ok: false, response: 'error out of range (10-100)' };
      }
      world.speedSetting = arg1;
      return { ok: true, response: 'ok' };
    case 'up': {
      if (!world.isFlying) return { ok: false, response: 'error not flying' };
      const dist = clamp(Number.isFinite(arg1) ? arg1 : 30, 20, 200);
      world.y = clamp(world.y + dist, 20, 950);
      return { ok: true, response: 'ok' };
    }
    case 'down': {
      if (!world.isFlying) return { ok: false, response: 'error not flying' };
      const dist = clamp(Number.isFinite(arg1) ? arg1 : 30, 20, 200);
      world.y = clamp(world.y - dist, 20, 950);
      return { ok: true, response: 'ok' };
    }
    case 'forward': {
      if (!world.isFlying) return { ok: false, response: 'error not flying' };
      const dist = clamp(Number.isFinite(arg1) ? arg1 : 40, 20, 300);
      const rad = (world.yaw * Math.PI) / 180;
      world.x = clamp(world.x + Math.sin(rad) * dist, -520, 520);
      world.z = clamp(world.z + Math.cos(rad) * dist, -420, 680);
      return { ok: true, response: 'ok' };
    }
    case 'back': {
      if (!world.isFlying) return { ok: false, response: 'error not flying' };
      const dist = clamp(Number.isFinite(arg1) ? arg1 : 40, 20, 300);
      const rad = (world.yaw * Math.PI) / 180;
      world.x = clamp(world.x - Math.sin(rad) * dist, -520, 520);
      world.z = clamp(world.z - Math.cos(rad) * dist, -420, 680);
      return { ok: true, response: 'ok' };
    }
    case 'left': {
      if (!world.isFlying) return { ok: false, response: 'error not flying' };
      const dist = clamp(Number.isFinite(arg1) ? arg1 : 40, 20, 300);
      const rad = (world.yaw * Math.PI) / 180;
      world.x = clamp(world.x - Math.cos(rad) * dist, -520, 520);
      world.z = clamp(world.z + Math.sin(rad) * dist, -420, 680);
      return { ok: true, response: 'ok' };
    }
    case 'right': {
      if (!world.isFlying) return { ok: false, response: 'error not flying' };
      const dist = clamp(Number.isFinite(arg1) ? arg1 : 40, 20, 300);
      const rad = (world.yaw * Math.PI) / 180;
      world.x = clamp(world.x + Math.cos(rad) * dist, -520, 520);
      world.z = clamp(world.z - Math.sin(rad) * dist, -420, 680);
      return { ok: true, response: 'ok' };
    }
    case 'cw': {
      if (!world.isFlying) return { ok: false, response: 'error not flying' };
      const deg = clamp(Number.isFinite(arg1) ? arg1 : 30, 1, 360);
      world.yaw = normalizeAngle(world.yaw + deg);
      return { ok: true, response: 'ok' };
    }
    case 'ccw': {
      if (!world.isFlying) return { ok: false, response: 'error not flying' };
      const deg = clamp(Number.isFinite(arg1) ? arg1 : 30, 1, 360);
      world.yaw = normalizeAngle(world.yaw - deg);
      return { ok: true, response: 'ok' };
    }
    case 'flip':
      if (!world.isFlying) return { ok: false, response: 'error not flying' };
      if (world.bat < 50) return { ok: false, response: 'error battery < 50%' };
      world.flipAnim = { dir: parts[1] || 'f', progress: 0 };
      return { ok: true, response: 'ok' };
    case 'ap':
    case 'setbitrate':
    case 'setfps':
    case 'setresolution':
    case 'downvision':
      return { ok: true, response: 'ok (simulado)' };
    default:
      return { ok: false, response: `unknown command: ${cmd}` };
  }
}

export function simWorldToTelemetry(world: SimWorldState): TelloTelemetry {
  return {
    mid: -1,
    x: Math.round(world.x),
    y: Math.round(world.z),
    z: Math.round(world.y),
    pitch: Math.round(world.pitch),
    roll: Math.round(world.roll),
    yaw: Math.round(world.yaw),
    vgx: Math.round(world.vx),
    vgy: Math.round(world.vz),
    vgz: Math.round(world.vy),
    templ: Math.round(world.temp),
    temph: Math.round(world.temp + 3),
    tof: computeSimTofCm(world),
    h: Math.round(world.y),
    bat: Math.round(world.bat),
    baro: Number((1013.2 - world.y * 0.0012).toFixed(2)),
    time: Math.round(world.flightTimeSec),
    agx: Math.round(world.pitch * 12),
    agy: Math.round(world.roll * 12),
    agz: -1000,
    wifiSnr: 92,
    speedSetting: world.speedSetting,
    isFlying: world.isFlying,
    connected: true,
    lastUpdated: Date.now(),
  };
}

interface ProjectedPoint {
  sx: number;
  sy: number;
  depth: number;
}

function projectPoint(
  wx: number,
  wy: number,
  wz: number,
  world: SimWorldState,
  width: number,
  height: number
): ProjectedPoint | null {
  const dx = wx - world.x;
  const dy = wy - Math.max(18, world.y);
  const dz = wz - world.z;

  const yawRad = (world.yaw * Math.PI) / 180;
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);

  const cx = dx * cosY - dz * sinY;
  const cz = dx * sinY + dz * cosY;

  if (cz <= 18) return null;

  const pitchOffset = (world.pitch * Math.PI) / 180;
  const cy = dy - Math.sin(pitchOffset) * cz * 0.4;

  const focal = width * 0.72;
  let sx = width / 2 + (cx / cz) * focal;
  let sy = height / 2 - (cy / cz) * focal;

  const rollRad = (world.roll * Math.PI) / 180;
  const rx = sx - width / 2;
  const ry = sy - height / 2;
  sx = width / 2 + rx * Math.cos(rollRad) - ry * Math.sin(rollRad);
  sy = height / 2 + rx * Math.sin(rollRad) + ry * Math.cos(rollRad);

  return { sx, sy, depth: cz };
}

export function renderSimWorldFrame(
  ctx: CanvasRenderingContext2D,
  world: SimWorldState,
  width: number,
  height: number
): DetectedFace[] {
  const detectedFaces: DetectedFace[] = [];
  const horizonY = height / 2 - world.pitch * 4;

  const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
  skyGrad.addColorStop(0, '#0c1526');
  skyGrad.addColorStop(1, '#1e293b');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, Math.max(0, horizonY));

  const floorGrad = ctx.createLinearGradient(0, horizonY, 0, height);
  floorGrad.addColorStop(0, '#0f172a');
  floorGrad.addColorStop(1, '#060911');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, Math.max(0, horizonY), width, height - Math.max(0, horizonY));

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.lineWidth = 1;
  for (let gx = -500; gx <= 500; gx += 100) {
    const p1 = projectPoint(gx, 0, -350, world, width, height);
    const p2 = projectPoint(gx, 0, 750, world, width, height);
    if (p1 && p2) {
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.stroke();
    }
  }
  for (let gz = -300; gz <= 700; gz += 100) {
    const p1 = projectPoint(-500, 0, gz, world, width, height);
    const p2 = projectPoint(500, 0, gz, world, width, height);
    if (p1 && p2) {
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.stroke();
    }
  }

  const padCorners = [
    projectPoint(-45, 1, -165, world, width, height),
    projectPoint(45, 1, -165, world, width, height),
    projectPoint(45, 1, -75, world, width, height),
    projectPoint(-45, 1, -75, world, width, height),
  ];
  if (padCorners.every(Boolean)) {
    ctx.fillStyle = 'rgba(245, 158, 11, 0.18)';
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padCorners[0]!.sx, padCorners[0]!.sy);
    for (let i = 1; i < 4; i++) ctx.lineTo(padCorners[i]!.sx, padCorners[i]!.sy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  type RenderItem =
    | { kind: 'obs'; obs: SimObstacle; depth: number }
    | { kind: 'person'; person: SimPerson; depth: number };

  const items: RenderItem[] = [];
  for (const obs of world.obstacles) {
    const p = projectPoint(obs.x, obs.height / 2, obs.z, world, width, height);
    if (p) items.push({ kind: 'obs', obs, depth: p.depth });
  }
  for (const person of world.people) {
    const p = projectPoint(person.x, person.height / 2, person.z, world, width, height);
    if (p) items.push({ kind: 'person', person, depth: p.depth });
  }
  items.sort((a, b) => b.depth - a.depth);

  for (const item of items) {
    if (item.kind === 'obs') {
      const { obs } = item;
      const base = projectPoint(obs.x, 0, obs.z, world, width, height);
      const top = projectPoint(obs.x, obs.height, obs.z, world, width, height);
      if (!base || !top) continue;
      const screenH = Math.max(8, base.sy - top.sy);
      const screenW = (obs.width / base.depth) * (width * 0.72);
      const left = base.sx - screenW / 2;
      const topY = top.sy;

      ctx.fillStyle = obs.color;
      ctx.fillRect(left, topY, screenW, screenH);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(left, topY, screenW, screenH);

      if (obs.id !== 'wall-n') {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.45)';
        ctx.fillRect(left, base.sy - Math.min(18, screenH * 0.15), screenW, 6);
      }
    } else {
      const { person } = item;
      const feet = projectPoint(person.x, 0, person.z, world, width, height);
      const headTop = projectPoint(person.x, person.height, person.z, world, width, height);
      const headCenter = projectPoint(person.x, person.height - 14, person.z, world, width, height);
      if (!feet || !headTop || !headCenter) continue;

      const totalH = Math.max(20, feet.sy - headTop.sy);
      const headR = clamp((13 / headCenter.depth) * (width * 0.72), 6, 90);
      const torsoW = headR * 2.6;
      const torsoH = totalH * 0.42;

      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath();
      ctx.ellipse(feet.sx, feet.sy, torsoW * 0.65, headR * 0.35, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#1e293b';
      ctx.fillRect(feet.sx - torsoW * 0.36, feet.sy - totalH * 0.42, torsoW * 0.28, totalH * 0.42);
      ctx.fillRect(feet.sx + torsoW * 0.08, feet.sy - totalH * 0.42, torsoW * 0.28, totalH * 0.42);

      ctx.fillStyle = person.shirtColor;
      ctx.beginPath();
      ctx.roundRect(
        headCenter.sx - torsoW / 2,
        headCenter.sy + headR * 1.15,
        torsoW,
        torsoH,
        Math.min(8, headR * 0.4)
      );
      ctx.fill();

      ctx.fillStyle = person.skinColor;
      ctx.beginPath();
      ctx.arc(headCenter.sx, headCenter.sy, headR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = person.hairColor;
      ctx.beginPath();
      ctx.arc(headCenter.sx, headCenter.sy - headR * 0.15, headR * 1.03, Math.PI, 0);
      ctx.fill();

      if (headR > 9) {
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(headCenter.sx - headR * 0.34, headCenter.sy - headR * 0.05, Math.max(1.5, headR * 0.12), 0, Math.PI * 2);
        ctx.arc(headCenter.sx + headR * 0.34, headCenter.sy - headR * 0.05, Math.max(1.5, headR * 0.12), 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#7c2d12';
        ctx.lineWidth = Math.max(1, headR * 0.09);
        ctx.beginPath();
        ctx.arc(headCenter.sx, headCenter.sy + headR * 0.3, headR * 0.28, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
      }

      if (
        headCenter.sx > headR &&
        headCenter.sx < width - headR &&
        headCenter.sy > headR &&
        headCenter.sy < height - headR &&
        headCenter.depth < 620
      ) {
        const pad = headR * 1.35;
        const box: BoundingBox = {
          xmin: clamp(((headCenter.sx - pad) / width) * 1000, 0, 1000),
          xmax: clamp(((headCenter.sx + pad) / width) * 1000, 0, 1000),
          ymin: clamp(((headCenter.sy - pad) / height) * 1000, 0, 1000),
          ymax: clamp(((headCenter.sy + pad) / height) * 1000, 0, 1000),
        };
        detectedFaces.push({
          id: person.id,
          label: person.name,
          confidence: Number(clamp(0.98 - headCenter.depth / 2000, 0.72, 0.99).toFixed(2)),
          box,
          facingCamera: true,
          estimatedDistanceCm: Math.round(headCenter.depth),
        });
      }
    }
  }

  return detectedFaces;
}
