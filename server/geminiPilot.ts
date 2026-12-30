import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AiVisionAnalysis, CinematicShotMode, TelloTelemetry } from '../src/types/tello';

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY no está configurada en el entorno del servidor.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const CINEMATIC_DIRECTIVES: Record<CinematicShotMode, string> = {
  none: 'Navegación autónoma estándar con evasión de obstáculos.',
  tracking:
    'Toma Seguimiento Activo: mantén el rostro/persona centrado en el tercio medio del encuadre a ~160-190 cm ajustando yaw, altura y distancia con suavidad, esquivando obstáculos laterales.',
  orbit:
    'Toma Órbita 360°: desplázate lateralmente ("left 30" o "right 30") mientras giras en sentido opuesto ("cw 20" o "ccw 20") para rodear al sujeto manteniéndolo siempre en el centro del cuadro.',
  dronie:
    'Toma Dronie Cinematográfico: verifica que el rostro esté centrado; si lo está, retrocede y asciende suavemente ("back 40" o "up 30") manteniendo el encuadre sin chocar atrás.',
  crane:
    'Toma Grúa / Revelación Vertical: asciende suavemente ("up 30") mientras mantienes la estabilidad de encuadre sobre el sujeto y verificas altura segura.',
  helix:
    'Toma Espiral Ascendente al aire libre: combina desplazamiento lateral y ascenso ("up 20" o "cw 20") manteniendo al sujeto encuadrado mientras ganas altura panorámica.',
  boomerang:
    'Toma Bumerán Exterior: aléjate diagonalmente del sujeto ("back 40") manteniendo visión trasera despejada para luego regresar hacia el punto inicial.',
  panorama360:
    'Panorámica 360°: gira en pasos regulares ("cw 45") verificando que no haya obstáculos cercanos mientras se capturan vistas del horizonte.',
};

export async function analyzeDroneFrame(params: {
  imageBase64: string;
  mimeType: string;
  telemetry: Partial<TelloTelemetry>;
  missionGoal: string;
  faceTrackingActive: boolean;
  cinematicMode?: CinematicShotMode;
  recentActions: string[];
}): Promise<AiVisionAnalysis> {
  const started = Date.now();
  const ai = getAiClient();

  const cleanBase64 = params.imageBase64.replace(/^data:image\/\w+;base64,/, '');
  const shotMode: CinematicShotMode = params.cinematicMode || 'none';

  const systemInstruction = `Eres el copiloto de visión computacional, evasión de obstáculos y cinematografía aérea de un dron DJI Ryze Tello.
Analiza EXCLUSIVAMENTE la imagen proveniente de la cámara frontal del dron y su telemetría para:
1. Detectar rostros/personas visibles (coordenadas normalizadas 0..1000 en [ymin, xmin, ymax, xmax]), estimar distancia en cm, y si miran hacia la cámara.
2. Detectar obstáculos físicos o peligros de colisión (paredes, columnas, techos bajos, objetos cercanos).
3. Decidir LA MEJOR maniobra inmediata segura usando el SDK 2.0 del Tello y un vector proporcional rcVector (-100..100) suave para tomas profesionales.
Comandos SDK válidos permitidos: "hover", "forward 30", "forward 50", "back 30", "left 30", "right 30", "up 20", "down 20", "cw 20", "ccw 20", "cw 45", "ccw 45", "land".
Regla de seguridad prioritaria: Si la batería está por debajo de 15% o el sensor ToF indica < 30 cm con obstáculo frontal inminente, activa safetyHold=true y elige "hover" o "land" (o retrocede/esquiva si es seguro).
Modo cinematográfico activo: ${CINEMATIC_DIRECTIVES[shotMode]}
Responde siempre en español claro y técnico en sceneSummary y reason.`;

  const prompt = `Objetivo de misión actual: "${params.missionGoal || 'Exploración autónoma segura y detección facial'}"
Modo de toma automática: ${shotMode}
Seguimiento facial activo: ${params.faceTrackingActive ? 'SÍ' : 'NO'}
Telemetría del dron: Altura=${params.telemetry.h ?? 0}cm, ToF=${params.telemetry.tof ?? 100}cm, Batería=${params.telemetry.bat ?? 100}%, Yaw=${params.telemetry.yaw ?? 0}°, Pitch=${params.telemetry.pitch ?? 0}°, Roll=${params.telemetry.roll ?? 0}°, Volando=${params.telemetry.isFlying ? 'SÍ' : 'NO'}.
Últimas maniobras ejecutadas: ${params.recentActions.slice(-4).join(' -> ') || 'Ninguna'}.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType || 'image/jpeg',
            data: cleanBase64,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          faces: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                label: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
                facingCamera: { type: Type.BOOLEAN },
                estimatedDistanceCm: { type: Type.NUMBER },
                box: {
                  type: Type.OBJECT,
                  properties: {
                    ymin: { type: Type.NUMBER },
                    xmin: { type: Type.NUMBER },
                    ymax: { type: Type.NUMBER },
                    xmax: { type: Type.NUMBER },
                  },
                  required: ['ymin', 'xmin', 'ymax', 'xmax'],
                },
              },
              required: ['id', 'label', 'confidence', 'facingCamera', 'estimatedDistanceCm', 'box'],
            },
          },
          obstacles: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                severity: { type: Type.STRING },
                box: {
                  type: Type.OBJECT,
                  properties: {
                    ymin: { type: Type.NUMBER },
                    xmin: { type: Type.NUMBER },
                    ymax: { type: Type.NUMBER },
                    xmax: { type: Type.NUMBER },
                  },
                  required: ['ymin', 'xmin', 'ymax', 'xmax'],
                },
              },
              required: ['label', 'severity', 'box'],
            },
          },
          sceneSummary: { type: Type.STRING },
          navigationDecision: {
            type: Type.OBJECT,
            properties: {
              sdkCommand: { type: Type.STRING },
              reason: { type: Type.STRING },
              safetyHold: { type: Type.BOOLEAN },
              rcVector: {
                type: Type.OBJECT,
                properties: {
                  lr: { type: Type.NUMBER },
                  fb: { type: Type.NUMBER },
                  ud: { type: Type.NUMBER },
                  yaw: { type: Type.NUMBER },
                },
                required: ['lr', 'fb', 'ud', 'yaw'],
              },
            },
            required: ['sdkCommand', 'reason', 'safetyHold', 'rcVector'],
          },
        },
        required: ['faces', 'obstacles', 'sceneSummary', 'navigationDecision'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim());
  return {
    timestamp: Date.now(),
    faces: Array.isArray(parsed.faces) ? parsed.faces : [],
    obstacles: Array.isArray(parsed.obstacles) ? parsed.obstacles : [],
    sceneSummary: parsed.sceneSummary || 'Análisis visual completado.',
    navigationDecision: parsed.navigationDecision || {
      sdkCommand: 'hover',
      rcVector: { lr: 0, fb: 0, ud: 0, yaw: 0 },
      reason: 'Manteniendo posición estable.',
      safetyHold: false,
    },
    latencyMs: Date.now() - started,
  };
}

export async function generateMissionPlan(objective: string): Promise<{
  title: string;
  steps: Array<{ command: string; description: string; waitMs: number; aiCheck: boolean }>;
}> {
  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Crea un plan de vuelo seguro paso a paso para un dron DJI Ryze Tello en exteriores o espacios despejados basado en esta misión: "${objective}".`,
    config: {
      systemInstruction: `Eres un planificador de vuelo experto en DJI Tello SDK 2.0.
Genera entre 4 y 8 pasos secuenciales ejecutables.
Comandos SDK válidos: "takeoff", "land", "up X" (20-150), "down X" (20-150), "forward X" (20-200), "back X" (20-200), "left X" (20-200), "right X" (20-200), "cw X" (1-360), "ccw X" (1-360), "speed X" (10-100), "flip f/b/l/r".
Para misiones de búsqueda o seguimiento, marca aiCheck=true en los pasos donde el dron deba verificar la cámara con IA.
Responde en español.`,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          steps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                command: { type: Type.STRING },
                description: { type: Type.STRING },
                waitMs: { type: Type.NUMBER },
                aiCheck: { type: Type.BOOLEAN },
              },
              required: ['command', 'description', 'waitMs', 'aiCheck'],
            },
          },
        },
        required: ['title', 'steps'],
      },
    },
  });

  return JSON.parse((response.text ?? '{"title":"Misión","steps":[]}').trim());
}

export async function askFirmwareAdvisor(question: string, droneVariant: string): Promise<string> {
  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Variante del dron: ${droneVariant}\nConsulta del usuario: ${question}`,
    config: {
      systemInstruction: `Eres un ingeniero especialista en hardware embebido y drones DJI Ryze Tello / Tello EDU / RoboMaster TT.
Sé técnicamente honesto y preciso:
- El Tello estándar y Tello EDU usan un SoC Intel Movidius Myriad 2 VPU con bootloader cifrado y firmware firmado (.bin); NO existe un firmware personalizado que permita ejecutar modelos LLM/visión complejos directamente dentro del chip del Tello.
- Sin embargo, SÍ se puede dar inteligencia artificial real al Tello mediante:
  1) Arquitectura Offboard Companion AI (Celular Android con Termux / servidor / Raspberry Pi conectado por UDP 8889/8890/11111 + Gemini Vision).
  2) Modo Wi-Fi Station (comando SDK "ap <ssid> <password>" disponible en Tello EDU / firmware actualizado, o router repetidor) para que el dron y la estación tengan internet simultáneo.
  3) Carga útil ultraligera (<18g) como ESP32-CAM o Pi Zero 2 W en Tello EDU/Talent (puerto UART SDK en RoboMaster TT).
Responde en español, de forma práctica, estructurada y directa.`,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  return response.text ?? 'No se pudo generar respuesta.';
}
