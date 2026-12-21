import { CATALOG_MAP } from './catalog';
import type { Node2D, Opening, RoomItem, RoomMetrics, RoomScene, Wall } from './schema';

export interface WallGeometry {
  wall: Wall;
  start: Node2D;
  end: Node2D;
  length: number;
  angle: number; // atan2(dz, dx)
  dx: number;
  dz: number;
  dirX: number;
  dirZ: number;
  normalX: number; // inward unit normal (pointing toward room centroid when possible)
  normalZ: number;
  midX: number;
  midZ: number;
}

export function getNodeMap(scene: RoomScene): Map<string, Node2D> {
  return new Map(scene.nodes.map((n) => [n.id, n]));
}

export function getWallGeometry(
  wall: Wall,
  nodeMap: Map<string, Node2D>,
  centroid?: { x: number; z: number }
): WallGeometry | null {
  const start = nodeMap.get(wall.startId);
  const end = nodeMap.get(wall.endId);
  if (!start || !end) return null;
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const length = Math.hypot(dx, dz);
  if (length < 1e-4) return null;
  const dirX = dx / length;
  const dirZ = dz / length;
  let normalX = -dirZ;
  let normalZ = dirX;
  const midX = (start.x + end.x) / 2;
  const midZ = (start.z + end.z) / 2;
  if (centroid) {
    const toCenterX = centroid.x - midX;
    const toCenterZ = centroid.z - midZ;
    if (normalX * toCenterX + normalZ * toCenterZ < 0) {
      normalX = -normalX;
      normalZ = -normalZ;
    }
  }
  return {
    wall,
    start,
    end,
    length,
    angle: Math.atan2(dz, dx),
    dx,
    dz,
    dirX,
    dirZ,
    normalX,
    normalZ,
    midX,
    midZ,
  };
}

export function extractClosedLoop(scene: RoomScene): {
  isClosed: boolean;
  polygon: Array<{ x: number; z: number }>;
} {
  if (scene.walls.length < 3 || scene.nodes.length < 3) {
    return { isClosed: false, polygon: [] };
  }
  const nodeMap = getNodeMap(scene);
  const adj = new Map<string, string[]>();
  for (const wall of scene.walls) {
    if (!nodeMap.has(wall.startId) || !nodeMap.has(wall.endId)) continue;
    adj.set(wall.startId, [...(adj.get(wall.startId) ?? []), wall.endId]);
    adj.set(wall.endId, [...(adj.get(wall.endId) ?? []), wall.startId]);
  }
  // Check if all participating nodes have degree 2 (clean closed loop) or find a simple cycle
  const startId = scene.walls[0].startId;
  const visited: string[] = [startId];
  let prevId = '';
  let currId = startId;
  for (let i = 0; i < scene.walls.length + 1; i++) {
    const neighbors = adj.get(currId) ?? [];
    const next = neighbors.find((n) => n !== prevId);
    if (!next) break;
    if (next === startId && visited.length >= 3) {
      const polygon = visited
        .map((id) => nodeMap.get(id))
        .filter((n): n is Node2D => Boolean(n))
        .map((n) => ({ x: n.x, z: n.z }));
      return { isClosed: true, polygon };
    }
    if (visited.includes(next)) break;
    visited.push(next);
    prevId = currId;
    currId = next;
  }
  return { isClosed: false, polygon: [] };
}

export function polygonArea(polygon: Array<{ x: number; z: number }>): number {
  if (polygon.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return Math.abs(sum) / 2;
}

export function computeRoomMetrics(scene: RoomScene): RoomMetrics {
  const nodeMap = getNodeMap(scene);
  if (scene.nodes.length === 0 || scene.walls.length === 0) {
    return {
      widthM: 0,
      depthM: 0,
      heightM: scene.ceilingHeight,
      areaSqM: 0,
      perimeterM: 0,
      isClosed: false,
      minX: 0,
      maxX: 0,
      minZ: 0,
      maxZ: 0,
      centerX: 0,
      centerZ: 0,
      wallCount: scene.walls.length,
      openingCount: scene.openings.length,
      itemCount: scene.items.length,
      polygon: [],
    };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let perimeterM = 0;

  for (const wall of scene.walls) {
    const s = nodeMap.get(wall.startId);
    const e = nodeMap.get(wall.endId);
    if (!s || !e) continue;
    minX = Math.min(minX, s.x, e.x);
    maxX = Math.max(maxX, s.x, e.x);
    minZ = Math.min(minZ, s.z, e.z);
    maxZ = Math.max(maxZ, s.z, e.z);
    perimeterM += Math.hypot(e.x - s.x, e.z - s.z);
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 0;
    minZ = 0;
    maxZ = 0;
  }

  const widthM = Math.max(0, maxX - minX);
  const depthM = Math.max(0, maxZ - minZ);
  const { isClosed, polygon } = extractClosedLoop(scene);
  const areaSqM = isClosed ? polygonArea(polygon) : 0;

  return {
    widthM: Number(widthM.toFixed(3)),
    depthM: Number(depthM.toFixed(3)),
    heightM: scene.ceilingHeight,
    areaSqM: Number(areaSqM.toFixed(3)),
    perimeterM: Number(perimeterM.toFixed(3)),
    isClosed,
    minX,
    maxX,
    minZ,
    maxZ,
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
    wallCount: scene.walls.length,
    openingCount: scene.openings.length,
    itemCount: scene.items.length,
    polygon,
  };
}

export function getAllWallGeometries(scene: RoomScene): WallGeometry[] {
  const nodeMap = getNodeMap(scene);
  const metrics = computeRoomMetrics(scene);
  const centroid = scene.walls.length > 0 ? { x: metrics.centerX, z: metrics.centerZ } : undefined;
  return scene.walls
    .map((w) => getWallGeometry(w, nodeMap, centroid))
    .filter((g): g is WallGeometry => Boolean(g));
}

export function clampOpeningOffset(
  wallLength: number,
  openingWidth: number,
  requestedOffset: number,
  margin = 0.08
): number {
  const half = openingWidth / 2;
  const minOffset = Math.min(wallLength / 2, half + margin);
  const maxOffset = Math.max(wallLength / 2, wallLength - half - margin);
  return Number(Math.max(minOffset, Math.min(maxOffset, requestedOffset)).toFixed(3));
}

export function projectPointToWall(
  x: number,
  z: number,
  geom: WallGeometry
): { distance: number; offset: number; projX: number; projZ: number; t: number } {
  const vx = x - geom.start.x;
  const vz = z - geom.start.z;
  const rawT = (vx * geom.dx + vz * geom.dz) / (geom.length * geom.length);
  const t = Math.max(0, Math.min(1, rawT));
  const projX = geom.start.x + t * geom.dx;
  const projZ = geom.start.z + t * geom.dz;
  return {
    distance: Math.hypot(x - projX, z - projZ),
    offset: t * geom.length,
    projX,
    projZ,
    t,
  };
}

export function findNearestWall(
  scene: RoomScene,
  x: number,
  z: number,
  maxDistance = 0.8
): { geom: WallGeometry; projection: ReturnType<typeof projectPointToWall> } | null {
  const geoms = getAllWallGeometries(scene);
  let best: { geom: WallGeometry; projection: ReturnType<typeof projectPointToWall> } | null = null;
  for (const geom of geoms) {
    const projection = projectPointToWall(x, z, geom);
    if (projection.distance <= maxDistance && (!best || projection.distance < best.projection.distance)) {
      best = { geom, projection };
    }
  }
  return best;
}

export function getOpeningWorldCenter(geom: WallGeometry, opening: Opening): { x: number; z: number } {
  return {
    x: geom.start.x + geom.dirX * opening.offset,
    z: geom.start.z + geom.dirZ * opening.offset,
  };
}

export interface Point2 {
  x: number;
  z: number;
}

export function getItemCorners(item: RoomItem): Point2[] {
  const hw = item.width / 2;
  const hd = item.depth / 2;
  const cos = Math.cos(item.rotation);
  const sin = Math.sin(item.rotation);
  const local: Array<[number, number]> = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  return local.map(([lx, lz]) => ({
    x: item.x + lx * cos + lz * sin,
    z: item.z - lx * sin + lz * cos,
  }));
}

export function getItemAABB(item: RoomItem): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const corners = getItemCorners(item);
  return {
    minX: Math.min(...corners.map((c) => c.x)),
    maxX: Math.max(...corners.map((c) => c.x)),
    minZ: Math.min(...corners.map((c) => c.z)),
    maxZ: Math.max(...corners.map((c) => c.z)),
  };
}

export function aabbOverlap(
  a: { minX: number; maxX: number; minZ: number; maxZ: number },
  b: { minX: number; maxX: number; minZ: number; maxZ: number },
  tolerance = 0.03
): boolean {
  return (
    a.minX < b.maxX - tolerance &&
    a.maxX > b.minX + tolerance &&
    a.minZ < b.maxZ - tolerance &&
    a.maxZ > b.minZ + tolerance
  );
}

export function isItemBlockingWalk(item: RoomItem): boolean {
  const def = CATALOG_MAP.get(item.kind);
  if (def && !def.blocksWalk) return false;
  return item.elevation < 1.2 && item.height > 0.1;
}

export function snapValue(value: number, step: number): number {
  if (step <= 0) return value;
  return Number((Math.round(value / step) * step).toFixed(4));
}

export function snapAngle(
  startX: number,
  startZ: number,
  endX: number,
  endZ: number,
  enabled: boolean
): { x: number; z: number } {
  if (!enabled) return { x: endX, z: endZ };
  const dx = endX - startX;
  const dz = endZ - startZ;
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return { x: endX, z: endZ };
  const angle = Math.atan2(dz, dx);
  const snapRad = Math.PI / 4; // 45-degree increments
  const nearest = Math.round(angle / snapRad) * snapRad;
  if (Math.abs(angle - nearest) < 0.14) {
    return {
      x: Number((startX + Math.cos(nearest) * len).toFixed(4)),
      z: Number((startZ + Math.sin(nearest) * len).toFixed(4)),
    };
  }
  return { x: endX, z: endZ };
}

export function resolveWalkCollision(
  scene: RoomScene,
  currentX: number,
  currentZ: number,
  nextX: number,
  nextZ: number,
  radius = 0.28
): { x: number; z: number } {
  const geoms = getAllWallGeometries(scene);

  const hitsWall = (px: number, pz: number): boolean => {
    for (const geom of geoms) {
      const proj = projectPointToWall(px, pz, geom);
      if (proj.distance < geom.wall.thickness / 2 + radius) {
        // Allow passing through doors that sit at this offset
        const wallOpenings = scene.openings.filter(
          (o) => o.wallId === geom.wall.id && o.type === 'door'
        );
        const throughDoor = wallOpenings.some(
          (o) => Math.abs(proj.offset - o.offset) < Math.max(0.2, o.width / 2 - radius * 0.4)
        );
        if (!throughDoor) return true;
      }
    }
    return false;
  };

  let outX = nextX;
  let outZ = nextZ;
  if (hitsWall(outX, outZ)) {
    if (!hitsWall(nextX, currentZ)) {
      outZ = currentZ;
    } else if (!hitsWall(currentX, nextZ)) {
      outX = currentX;
    } else {
      outX = currentX;
      outZ = currentZ;
    }
  }
  return { x: outX, z: outZ };
}
