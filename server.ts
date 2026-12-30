import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { TelloUdpBridge, generateLocalBridgeScript } from './server/telloBridge';
import { analyzeDroneFrame, askFirmwareAdvisor, generateMissionPlan } from './server/geminiPilot';

const PORT = 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const server = http.createServer(app);
  const telloBridge = new TelloUdpBridge();

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/ws/tello') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        const role = url.searchParams.get('role');
        if (role === 'bridge') {
          telloBridge.registerRelayClient(ws);
        } else {
          telloBridge.registerUiClient(ws);
        }
      });
    } else {
      // Let Vite handle other upgrade requests (if any) or destroy unknown paths
    }
  });

  // Bridge status & command endpoints
  app.get('/api/tello/status', (_req, res) => {
    res.json(telloBridge.status);
  });

  app.post('/api/tello/command', async (req, res) => {
    const { command, fireAndForget } = req.body ?? {};
    if (typeof command !== 'string' || !command.trim()) {
      res.status(400).json({ ok: false, error: 'Comando SDK requerido' });
      return;
    }
    const result = await telloBridge.sendCommand(command, Boolean(fireAndForget));
    res.json(result);
  });

  app.post('/api/tello/config', (req, res) => {
    const { telloIp } = req.body ?? {};
    if (typeof telloIp === 'string' && telloIp.trim()) {
      telloBridge.setTelloIp(telloIp);
    }
    res.json(telloBridge.status);
  });

  app.get('/api/bridge/script', (_req, res) => {
    const script = generateLocalBridgeScript();
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.send(script);
  });

  // Server-side Gemini Vision & Autonomous Navigation API
  app.post('/api/ai/analyze-frame', async (req, res) => {
    try {
      const {
        imageBase64,
        mimeType,
        telemetry,
        missionGoal,
        faceTrackingActive,
        cinematicMode,
        recentActions,
      } = req.body ?? {};
      if (!imageBase64) {
        res.status(400).json({ error: 'Se requiere imageBase64 para el análisis visual.' });
        return;
      }
      const analysis = await analyzeDroneFrame({
        imageBase64,
        mimeType: mimeType || 'image/jpeg',
        telemetry: telemetry || {},
        missionGoal: missionGoal || '',
        faceTrackingActive: Boolean(faceTrackingActive),
        cinematicMode: cinematicMode || 'none',
        recentActions: Array.isArray(recentActions) ? recentActions : [],
      });
      res.json(analysis);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error en análisis Gemini Vision';
      console.error('[GeminiPilot] analyze-frame error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/mission-plan', async (req, res) => {
    try {
      const { objective } = req.body ?? {};
      if (typeof objective !== 'string' || !objective.trim()) {
        res.status(400).json({ error: 'Describe el objetivo de la misión.' });
        return;
      }
      const plan = await generateMissionPlan(objective);
      res.json(plan);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error generando plan de vuelo';
      console.error('[GeminiPilot] mission-plan error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/firmware-advisor', async (req, res) => {
    try {
      const { question, droneVariant } = req.body ?? {};
      if (typeof question !== 'string' || !question.trim()) {
        res.status(400).json({ error: 'Escribe una consulta técnica.' });
        return;
      }
      const answer = await askFirmwareAdvisor(question, droneVariant || 'DJI Ryze Tello');
      res.json({ answer });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error consultando asesor técnico';
      console.error('[GeminiPilot] firmware-advisor error:', message);
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TelloAero server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start TelloAero server:', err);
  process.exit(1);
});
