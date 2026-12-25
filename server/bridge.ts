import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket, WebSocketServer } from 'ws';
import { CATALOG, DOOR_DEFAULTS, FINISHES, WINDOW_DEFAULTS } from '../src/scene/catalog';
import { applyRoomOp, validateRoom, type RoomOp } from '../src/scene/commands';
import { getInteractionAnchor } from '../src/scene/avatar';
import { computeRoomMetrics } from '../src/scene/geometry';
import { BUNDLED_3D_MODELS } from '../src/scene/modelSources';
import { createSceneFromPreset, ROOM_PRESETS } from '../src/scene/presets';
import type { RoomScene } from '../src/scene/schema';
import { formatArea, formatDimensions3D, metersToFeet, sqMetersToSqFeet } from '../src/scene/units';
import { roomToYaml, yamlToRoom } from '../src/scene/yaml';

const PORT = Number(process.env.ROOM_DESIGNER_PORT ?? 4177);
const DATA_DIR = path.resolve(process.cwd(), 'data', 'rooms');
const IMMERSIVE_DIR = path.resolve(process.cwd(), 'public', 'immersive');
const BAKE_JOBS_DIR = path.resolve(process.cwd(), 'scripts', 'blender', 'jobs');
const BAKE_RAW_DIR = path.resolve(process.cwd(), 'scripts', 'blender', 'raw_bakes');
const BLENDER_BIN = process.env.BLENDER_BIN ?? '/usr/bin/blender';
const PY_BIN =
  process.env.BAKE_PYTHON ??
  '/home/sahilarora/.gemini/antigravity/plugin_data/cad/venv/bin/python';
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(IMMERSIVE_DIR, { recursive: true });
fs.mkdirSync(BAKE_JOBS_DIR, { recursive: true });
fs.mkdirSync(BAKE_RAW_DIR, { recursive: true });

interface BakeJob {
  slug: string;
  roomId: string;
  roomName: string;
  quality: 'fast' | 'draft' | 'final';
  status: 'queued' | 'running' | 'encoding' | 'done' | 'error';
  stage: string;
  percent: number;
  startedAt: number;
  finishedAt?: number;
  error?: string;
  manifestUrl?: string;
}

const bakeJobs = new Map<string, BakeJob>();
let bakeRunning = false;
const bakeQueue: Array<{ job: BakeJob; scene: RoomScene }> = [];

function slugifyRoomId(raw: string): string {
  const cleaned = raw
    .replace(/^room-/, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'custom-room';
}

function listBakedRooms() {
  if (!fs.existsSync(IMMERSIVE_DIR)) return [];
  const entries = fs.readdirSync(IMMERSIVE_DIR, { withFileTypes: true });
  const baked: Array<{
    slug: string;
    id: string;
    name: string;
    manifestUrl: string;
    widthM: number;
    depthM: number;
    ceilingHeight: number;
    bakedAt: string;
  }> = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const manifestPath = path.join(IMMERSIVE_DIR, ent.name, 'scene.json');
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      const stat = fs.statSync(manifestPath);
      baked.push({
        slug: ent.name,
        id: String(m.id ?? ent.name),
        name: String(m.name ?? ent.name),
        manifestUrl: `/immersive/${ent.name}/scene.json`,
        widthM: Number(m.widthM ?? 0),
        depthM: Number(m.depthM ?? 0),
        ceilingHeight: Number(m.ceilingHeight ?? 0),
        bakedAt: stat.mtime.toISOString(),
      });
    } catch {
      // skip invalid manifest
    }
  }
  return baked;
}

function pumpBakeQueue() {
  if (bakeRunning || bakeQueue.length === 0) return;
  const next = bakeQueue.shift()!;
  bakeRunning = true;
  const { job, scene } = next;
  job.status = 'running';
  job.stage = 'Starting Blender Cycles…';
  job.percent = 2;
  broadcast({ type: 'bake_progress', job });

  const inputPath = path.join(BAKE_JOBS_DIR, `${job.slug}.json`);
  const rawDir = path.join(BAKE_RAW_DIR, job.slug);
  const outDir = path.join(IMMERSIVE_DIR, job.slug);
  fs.mkdirSync(rawDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(inputPath, JSON.stringify(scene, null, 2), 'utf8');

  const size = job.quality === 'final' ? '1536' : job.quality === 'draft' ? '1024' : '512';
  const samples = job.quality === 'final' ? '24' : job.quality === 'draft' ? '14' : '8';
  const bakerScript = path.resolve(process.cwd(), 'scripts', 'blender', 'bake_room_scene.py');
  const encoderScript = path.resolve(process.cwd(), 'scripts', 'encode-lightmaps.py');

  const bl = spawn(
    BLENDER_BIN,
    [
      '--background',
      '--python',
      bakerScript,
      '--',
      '--input',
      inputPath,
      '--raw-dir',
      rawDir,
      '--out-dir',
      outDir,
      '--size',
      size,
      '--samples',
      samples,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let tailErr = '';
  const handleLine = (line: string) => {
    const m = line.match(/^\[STAGE\]\s+(\d+)\s+(.+)$/);
    if (m) {
      job.percent = Math.min(92, Number(m[1]));
      job.stage = m[2].trim();
      broadcast({ type: 'bake_progress', job });
    }
  };
  let buf = '';
  bl.stdout.on('data', (chunk) => {
    buf += String(chunk);
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    lines.forEach(handleLine);
  });
  bl.stderr.on('data', (chunk) => {
    tailErr = (tailErr + String(chunk)).slice(-1200);
  });

  bl.on('error', (err) => {
    job.status = 'error';
    job.stage = 'Blender unavailable';
    job.error = err.message;
    job.finishedAt = Date.now();
    broadcast({ type: 'bake_progress', job });
    bakeRunning = false;
    pumpBakeQueue();
  });

  bl.on('close', (code) => {
    if (code !== 0) {
      job.status = 'error';
      job.stage = 'Cycles bake failed';
      job.error = tailErr.trim() || `Blender exited with code ${code}`;
      job.finishedAt = Date.now();
      broadcast({ type: 'bake_progress', job });
      bakeRunning = false;
      pumpBakeQueue();
      return;
    }

    job.status = 'encoding';
    job.stage = 'Encoding HDR WebP lightmaps…';
    job.percent = 94;
    broadcast({ type: 'bake_progress', job });

    const enc = spawn(
      PY_BIN,
      [encoderScript, '--raw-dir', rawDir, '--out-dir', outDir, '--slug', job.slug],
      { env: { ...process.env, PYTHONSAFEPATH: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let encErr = '';
    enc.stderr.on('data', (c) => {
      encErr = (encErr + String(c)).slice(-1000);
    });
    enc.on('close', (encCode) => {
      if (encCode !== 0) {
        job.status = 'error';
        job.stage = 'WebP encoding failed';
        job.error = encErr.trim() || `Encoder exited with code ${encCode}`;
      } else {
        job.status = 'done';
        job.stage = 'Ready';
        job.percent = 100;
        job.manifestUrl = `/immersive/${job.slug}/scene.json`;
      }
      job.finishedAt = Date.now();
      broadcast({ type: 'bake_progress', job });
      bakeRunning = false;
      pumpBakeQueue();
    });
  });
}

let activeScene: RoomScene = createSceneFromPreset('bedroom-standard');
const pendingPreviews = new Map<string, (dataUrl: string | null) => void>();

function formatSizeSummary(scene: RoomScene) {
  const m = computeRoomMetrics(scene);
  return {
    ...m,
    widthFt: metersToFeet(m.widthM),
    depthFt: metersToFeet(m.depthM),
    heightFt: metersToFeet(m.heightM),
    areaSqFt: sqMetersToSqFeet(m.areaSqM),
    formattedMetric: m.widthM > 0 ? `${formatDimensions3D(m.widthM, m.depthM, m.heightM, 'm')} · ${formatArea(m.areaSqM, 'm')}` : 'Empty canvas',
    formattedImperial: m.widthM > 0 ? `${formatDimensions3D(m.widthM, m.depthM, m.heightM, 'ft')} · ${formatArea(m.areaSqM, 'ft')}` : 'Empty canvas',
  };
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  });
  res.end(JSON.stringify(payload, null, 2));
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    });
    res.end();
    return;
  }

  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  const route = url.pathname;

  try {
    if (req.method === 'GET' && route === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        port: PORT,
        connectedClients: wss.clients.size,
        sceneId: activeScene.id,
        roomName: activeScene.name,
        revision: activeScene.revision,
      });
    }

    if (req.method === 'GET' && route === '/api/room') {
      return sendJson(res, 200, {
        scene: activeScene,
        metrics: formatSizeSummary(activeScene),
        validation: validateRoom(activeScene),
      });
    }

    if (req.method === 'GET' && route === '/api/presets') {
      const list = ROOM_PRESETS.map((p) => {
        const built = p.build();
        const metrics = formatSizeSummary(built);
        return {
          id: p.id,
          name: p.name,
          subtitle: p.subtitle,
          category: p.category,
          widthM: metrics.widthM,
          depthM: metrics.depthM,
          heightM: metrics.heightM,
          areaSqM: metrics.areaSqM,
          widthFt: metrics.widthFt,
          depthFt: metrics.depthFt,
          areaSqFt: metrics.areaSqFt,
          formattedMetric: metrics.formattedMetric,
          formattedImperial: metrics.formattedImperial,
          itemCount: built.items.length,
          openingCount: built.openings.length,
        };
      });
      return sendJson(res, 200, { presets: list });
    }

    if (req.method === 'GET' && route === '/api/catalog') {
      return sendJson(res, 200, {
        items: CATALOG,
        models3d: BUNDLED_3D_MODELS,
        openings: { door: DOOR_DEFAULTS, window: WINDOW_DEFAULTS },
        finishes: FINISHES,
      });
    }

    if (req.method === 'GET' && route === '/api/models') {
      return sendJson(res, 200, { models: BUNDLED_3D_MODELS });
    }

    if (req.method === 'GET' && route === '/api/bakes') {
      return sendJson(res, 200, {
        bakes: listBakedRooms(),
        jobs: [...bakeJobs.values()].map((j) => ({
          ...j,
          elapsedSec: Math.round(((j.finishedAt ?? Date.now()) - j.startedAt) / 1000),
        })),
      });
    }

    if (req.method === 'GET' && route.startsWith('/api/bake/')) {
      const slug = slugifyRoomId(decodeURIComponent(route.replace('/api/bake/', '')));
      const job = bakeJobs.get(slug);
      const manifestPath = path.join(IMMERSIVE_DIR, slug, 'scene.json');
      if (job) {
        return sendJson(res, 200, {
          ...job,
          elapsedSec: Math.round(((job.finishedAt ?? Date.now()) - job.startedAt) / 1000),
        });
      }
      if (fs.existsSync(manifestPath)) {
        return sendJson(res, 200, {
          slug,
          status: 'done',
          stage: 'Ready',
          percent: 100,
          manifestUrl: `/immersive/${slug}/scene.json`,
          elapsedSec: 0,
        });
      }
      return sendJson(res, 404, { slug, status: 'missing', error: 'Not baked yet' });
    }

    if (req.method === 'POST' && route === '/api/bake') {
      const body = await readJsonBody(req);
      const sceneInput = (body.scene as RoomScene | undefined) ?? activeScene;
      const quality: 'fast' | 'draft' | 'final' =
        body.quality === 'final' ? 'final' : body.quality === 'draft' ? 'draft' : 'fast';
      const slug = slugifyRoomId(String(body.slug ?? sceneInput.id ?? sceneInput.name));

      const existing = bakeJobs.get(slug);
      if (existing && (existing.status === 'queued' || existing.status === 'running' || existing.status === 'encoding')) {
        return sendJson(res, 202, {
          ...existing,
          elapsedSec: Math.round((Date.now() - existing.startedAt) / 1000),
        });
      }

      const job: BakeJob = {
        slug,
        roomId: sceneInput.id,
        roomName: sceneInput.name,
        quality,
        status: 'queued',
        stage: bakeRunning ? 'Queued behind current bake…' : 'Starting…',
        percent: 1,
        startedAt: Date.now(),
      };
      bakeJobs.set(slug, job);
      bakeQueue.push({ job, scene: sceneInput });
      pumpBakeQueue();
      return sendJson(res, 202, { ...job, elapsedSec: 0 });
    }

    if (req.method === 'GET' && route === '/api/vr-manifest') {
      const m = computeRoomMetrics(activeScene);
      const spawnX = m.isClosed ? m.centerX : 0;
      const spawnZ = m.isClosed ? Math.min(m.maxZ - 0.7, m.centerZ + Math.min(1.0, m.depthM * 0.25)) : 0;
      const interactables = activeScene.items
        .map((item) => getInteractionAnchor(item))
        .filter((a): a is NonNullable<typeof a> => Boolean(a))
        .map((a) => ({
          itemId: a.item.id,
          label: a.item.label,
          action: a.action,
          position: [a.anchorX, a.anchorY, a.anchorZ],
          yawRad: a.yaw,
        }));
      return sendJson(res, 200, {
        format: 'room-designer-vr-v1',
        coordinateSystem: { units: 'meters', handedness: 'right-handed', upAxis: 'Y', floorY: 0 },
        room: {
          id: activeScene.id,
          name: activeScene.name,
          widthM: m.widthM,
          depthM: m.depthM,
          heightM: m.heightM,
          areaSqM: m.areaSqM,
        },
        lightingMood: activeScene.lightingMood ?? 'day',
        spawnPoint: { position: [spawnX, 1.62, spawnZ], lookAt: [m.centerX, 1.45, m.centerZ] },
        teleportBounds: { minX: m.minX + 0.35, maxX: m.maxX - 0.35, minZ: m.minZ + 0.35, maxZ: m.maxZ - 0.35 },
        lights: activeScene.lights ?? [],
        interactables,
      });
    }

    if (req.method === 'GET' && route === '/api/yaml') {
      res.writeHead(200, { 'Content-Type': 'text/yaml; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(roomToYaml(activeScene));
      return;
    }

    if (req.method === 'POST' && route === '/api/yaml') {
      const body = await readJsonBody(req);
      const yamlText = typeof body.yaml === 'string' ? body.yaml : '';
      const parsed = yamlToRoom(yamlText);
      if (!parsed.ok || !parsed.scene) {
        return sendJson(res, 400, { ok: false, error: parsed.error ?? 'Invalid YAML' });
      }
      activeScene = parsed.scene;
      broadcast({
        type: 'scene_sync',
        scene: activeScene,
        source: 'agent',
        fit: true,
        label: `Applied YAML room: ${activeScene.name}`,
      });
      return sendJson(res, 200, {
        ok: true,
        scene: activeScene,
        metrics: formatSizeSummary(activeScene),
        validation: validateRoom(activeScene),
      });
    }

    if (req.method === 'GET' && route === '/api/rooms') {
      const files = fs
        .readdirSync(DATA_DIR)
        .filter((f) => f.endsWith('.json'))
        .map((file) => {
          const data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')) as RoomScene;
          return {
            id: path.basename(file, '.json'),
            name: data.name,
            updatedAt: data.updatedAt,
            metrics: formatSizeSummary(data),
          };
        });
      return sendJson(res, 200, { rooms: files });
    }

    if (req.method === 'POST' && route === '/api/op') {
      const body = await readJsonBody(req);
      const op = body.op as RoomOp | undefined;
      if (!op || !op.type) return sendJson(res, 400, { ok: false, error: 'Missing op payload' });
      const result = applyRoomOp(activeScene, op);
      if (result.error) return sendJson(res, 400, { ok: false, error: result.error });
      activeScene = result.scene;
      broadcast({
        type: 'scene_sync',
        scene: activeScene,
        source: 'agent',
        fit: Boolean(body.fit),
        label: typeof body.label === 'string' ? body.label : op.type,
      });
      return sendJson(res, 200, {
        ok: true,
        createdId: result.createdId,
        warnings: result.warnings,
        metrics: formatSizeSummary(activeScene),
        validation: validateRoom(activeScene),
        scene: activeScene,
      });
    }

    if (req.method === 'POST' && route === '/api/preset') {
      const body = await readJsonBody(req);
      const presetId = String(body.presetId ?? '');
      const preset = ROOM_PRESETS.find((p) => p.id === presetId);
      if (!preset) return sendJson(res, 404, { ok: false, error: `Unknown preset: ${presetId}` });
      activeScene = preset.build();
      broadcast({
        type: 'scene_sync',
        scene: activeScene,
        source: 'agent',
        fit: true,
        label: `Loaded ${preset.name}`,
      });
      return sendJson(res, 200, {
        ok: true,
        scene: activeScene,
        metrics: formatSizeSummary(activeScene),
      });
    }

    if (req.method === 'POST' && route === '/api/save') {
      const body = await readJsonBody(req);
      const rawId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : activeScene.name;
      const safeId = rawId.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '') || activeScene.id;
      const filePath = path.join(DATA_DIR, `${safeId}.json`);
      fs.writeFileSync(filePath, JSON.stringify(activeScene, null, 2), 'utf8');
      return sendJson(res, 200, { ok: true, id: safeId, filePath });
    }

    if (req.method === 'POST' && route === '/api/load') {
      const body = await readJsonBody(req);
      const safeId = String(body.id ?? '').replace(/[^a-z0-9-_]+/g, '');
      const filePath = path.join(DATA_DIR, `${safeId}.json`);
      if (!fs.existsSync(filePath)) return sendJson(res, 404, { ok: false, error: `Saved room not found: ${safeId}` });
      activeScene = JSON.parse(fs.readFileSync(filePath, 'utf8')) as RoomScene;
      broadcast({
        type: 'scene_sync',
        scene: activeScene,
        source: 'agent',
        fit: true,
        label: `Loaded ${activeScene.name}`,
      });
      return sendJson(res, 200, {
        ok: true,
        scene: activeScene,
        metrics: formatSizeSummary(activeScene),
      });
    }

    if (req.method === 'POST' && route === '/api/view') {
      const body = await readJsonBody(req);
      broadcast({
        type: 'focus_view',
        viewMode: body.viewMode,
        cameraTarget: body.cameraTarget,
        showCeiling: body.showCeiling,
        fit: body.fit,
        label: body.label ?? `View: ${String(body.viewMode ?? 'updated')}`,
      });
      return sendJson(res, 200, { ok: true, connectedClients: wss.clients.size });
    }

    if (req.method === 'POST' && route === '/api/preview') {
      const openClients = [...wss.clients].filter((c) => c.readyState === WebSocket.OPEN);
      if (openClients.length === 0) {
        return sendJson(res, 409, {
          ok: false,
          error: 'No browser viewport connected. Open http://localhost:5173 in your browser first.',
        });
      }
      const requestId = `prev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const dataUrl = await new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => {
          pendingPreviews.delete(requestId);
          resolve(null);
        }, 6000);
        pendingPreviews.set(requestId, (val) => {
          clearTimeout(timer);
          resolve(val);
        });
        openClients[0].send(JSON.stringify({ type: 'capture_preview', requestId }));
      });
      if (!dataUrl) {
        return sendJson(res, 504, {
          ok: false,
          error: 'Preview capture timed out. Ensure a 3D view (Split, 3D Orbit, or Walk) is visible.',
        });
      }
      const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
      const previewPath = path.join(DATA_DIR, 'latest-preview.png');
      fs.writeFileSync(previewPath, Buffer.from(base64, 'base64'));
      return sendJson(res, 200, {
        ok: true,
        savedPath: previewPath,
        mimeType: 'image/png',
        base64Length: base64.length,
        dataUrl,
      });
    }

    return sendJson(res, 404, { ok: false, error: `Route not found: ${route}` });
  } catch (err) {
    return sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(payload: unknown, exclude?: WebSocket) {
  const msg = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client !== exclude && client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  }
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'scene_sync', scene: activeScene, source: 'bridge', fit: true }));

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'scene_update' && msg.scene) {
        activeScene = msg.scene as RoomScene;
        broadcast({ type: 'scene_sync', scene: activeScene, source: 'browser' }, ws);
      } else if (msg.type === 'preview_result' && msg.requestId) {
        const resolver = pendingPreviews.get(msg.requestId);
        if (resolver) {
          pendingPreviews.delete(msg.requestId);
          resolver(typeof msg.dataUrl === 'string' ? msg.dataUrl : null);
        }
      }
    } catch {
      // ignore malformed messages
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[room-designer bridge] listening on http://127.0.0.1:${PORT} (ws://127.0.0.1:${PORT}/ws)`);
});
