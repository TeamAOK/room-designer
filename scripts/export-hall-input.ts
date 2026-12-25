/**
 * Exports our Grand Living & Dining Hall preset (with finishes resolved to hex + PBR)
 * into scripts/blender/grand-hall-input.json for Blender Cycles lightmap baking.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getFinish } from '../src/scene/catalog';
import { computeRoomMetrics, getAllWallGeometries } from '../src/scene/geometry';
import { createSceneFromPreset } from '../src/scene/presets';

const presetId = process.argv[2] ?? 'living-dining-hall';
const scene = createSceneFromPreset(presetId);
const metrics = computeRoomMetrics(scene);
const wallGeoms = getAllWallGeometries(scene);

const out = {
  id: scene.id,
  name: scene.name,
  widthM: metrics.widthM,
  depthM: metrics.depthM,
  ceilingHeight: scene.ceilingHeight,
  minX: metrics.minX,
  maxX: metrics.maxX,
  minZ: metrics.minZ,
  maxZ: metrics.maxZ,
  centerX: metrics.centerX,
  centerZ: metrics.centerZ,
  polygon: metrics.polygon,
  finishes: {
    wall: getFinish(scene.wallFinishId, 'wall-warm-white'),
    floor: getFinish(scene.floorFinishId, 'floor-oak'),
    ceiling: getFinish(scene.ceilingFinishId, 'wall-crisp-white'),
  },
  walls: wallGeoms.map((g) => ({
    id: g.wall.id,
    side: g.wall.id.replace(/^w-/, ''),
    startX: g.start.x,
    startZ: g.start.z,
    endX: g.end.x,
    endZ: g.end.z,
    length: g.length,
    angle: g.angle,
    thickness: g.wall.thickness,
    height: g.wall.height,
    finish: getFinish(g.wall.finishId, 'wall-warm-white'),
    openings: scene.openings
      .filter((o) => o.wallId === g.wall.id)
      .map((o) => ({
        ...o,
        finish: getFinish(o.finishId, o.type === 'door' ? 'opening-oak' : 'opening-white'),
      })),
  })),
  items: scene.items.map((item) => ({
    ...item,
    finish: getFinish(item.finishId),
    modelAbsPath: item.modelUrl
      ? path.resolve(process.cwd(), 'public', item.modelUrl.replace(/^\//, ''))
      : null,
  })),
  lights: scene.lights,
};

const outDir = path.resolve(process.cwd(), 'scripts', 'blender');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'grand-hall-input.json');
fs.writeFileSync(outFile, JSON.stringify(out, null, 2), 'utf8');
console.log(`Wrote ${outFile} (${out.walls.length} walls, ${out.items.length} items, ${out.lights.length} lights)`);
