import { computeRoomMetrics } from './geometry';
import type { RoomItem, RoomScene } from './schema';
import type { FurnitureVariant } from './variants';

export interface FitCheckResult {
  fits: boolean;
  reason?: string;
}

interface Box2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function rotatedBox(x: number, z: number, w: number, d: number, rot: number, shrink = 0.02): Box2D {
  const c = Math.abs(Math.cos(rot));
  const s = Math.abs(Math.sin(rot));
  const hw = Math.max(0.05, (w * c + d * s) * 0.5 - shrink);
  const hd = Math.max(0.05, (w * s + d * c) * 0.5 - shrink);
  return { minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd };
}

function boxesOverlap(a: Box2D, b: Box2D): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
}

function isBlockingItem(item: RoomItem): boolean {
  if (item.kind === 'rug' || item.kind === 'tv') return false;
  if (item.elevation > 0.6) return false;
  return true;
}

/**
 * Exact physical clearance check (walls, ceiling height, and neighboring furniture)
 * when replacing an existing item OR adding a new catalog item into a room.
 */
export function checkVariantFitsInRoom(
  scene: RoomScene,
  variant: FurnitureVariant,
  replaceItemId?: string
): FitCheckResult {
  const m = computeRoomMetrics(scene);
  if (!m.isClosed || m.widthM < 0.8 || m.depthM < 0.8) {
    return { fits: true };
  }

  // 1. Ceiling height clearance
  if (variant.elevation + variant.height > scene.ceilingHeight - 0.04) {
    return { fits: false, reason: 'Too tall for ceiling' };
  }

  // 2. Room span check (can it physically fit along either axis?)
  const fitsStraight = variant.width <= m.widthM - 0.24 && variant.depth <= m.depthM - 0.24;
  const fitsRotated = variant.depth <= m.widthM - 0.24 && variant.width <= m.depthM - 0.24;
  if (!fitsStraight && !fitsRotated) {
    return { fits: false, reason: 'Too large for room' };
  }

  const others = scene.items.filter((it) => it.id !== replaceItemId && isBlockingItem(it));
  const otherBoxes = others.map((it) => ({
    label: it.label,
    box: rotatedBox(it.x, it.z, it.width, it.depth, it.rotation, 0.02),
  }));

  // Ignore collision check for non-blocking items (rugs / wall-mounted TVs)
  if (variant.kind === 'rug' || variant.kind === 'tv' || variant.elevation > 0.6) {
    if (replaceItemId) {
      const target = scene.items.find((i) => i.id === replaceItemId);
      if (target) {
        const box = rotatedBox(target.x, target.z, variant.width, variant.depth, target.rotation, 0.01);
        const wallPad = 0.06;
        if (box.minX < m.minX + wallPad || box.maxX > m.maxX - wallPad || box.minZ < m.minZ + wallPad || box.maxZ > m.maxZ - wallPad) {
          return { fits: false, reason: 'Too wide for wall' };
        }
      }
    }
    return { fits: true };
  }

  // 3. Replacing an existing item in place — check walls + overlapping neighbors
  if (replaceItemId) {
    const target = scene.items.find((i) => i.id === replaceItemId);
    if (!target) return { fits: true };

    const box = rotatedBox(target.x, target.z, variant.width, variant.depth, target.rotation, 0.01);
    const wallPad = 0.06;
    if (
      box.minX < m.minX + wallPad ||
      box.maxX > m.maxX - wallPad ||
      box.minZ < m.minZ + wallPad ||
      box.maxZ > m.maxZ - wallPad
    ) {
      return { fits: false, reason: 'Hits wall' };
    }

    for (const o of otherBoxes) {
      if (boxesOverlap(box, o.box)) {
        return { fits: false, reason: `Overlaps ${o.label}` };
      }
    }
    return { fits: true };
  }

  // 4. Adding a new item — ensure at least one unobstructed spot exists inside the room
  const step = 0.35;
  for (const rot of [0, Math.PI / 2]) {
    const c = Math.abs(Math.cos(rot));
    const s = Math.abs(Math.sin(rot));
    const hw = (variant.width * c + variant.depth * s) * 0.5 + 0.08;
    const hd = (variant.width * s + variant.depth * c) * 0.5 + 0.08;
    for (let x = m.minX + hw; x <= m.maxX - hw; x += step) {
      for (let z = m.minZ + hd; z <= m.maxZ - hd; z += step) {
        const test = rotatedBox(x, z, variant.width, variant.depth, rot, 0.01);
        if (!otherBoxes.some((o) => boxesOverlap(test, o.box))) {
          return { fits: true };
        }
      }
    }
  }
  return { fits: false, reason: 'No open space' };
}

export interface PlacementSpot {
  x: number;
  z: number;
  rotation: number;
}

/**
 * Computes the natural wall-aligned inward-facing rotation for a furniture item at (x, z):
 * back flush against the nearest wall, front (+Z local) pointing strictly perpendicular into the room.
 */
export function getNearestWallOrientation(
  scene: RoomScene,
  x: number,
  z: number
): { side: 'north' | 'south' | 'west' | 'east'; rotation: number; dist: number } {
  const m = computeRoomMetrics(scene);
  const dn = Math.abs(z - m.minZ);
  const ds = Math.abs(m.maxZ - z);
  const dw = Math.abs(x - m.minX);
  const de = Math.abs(m.maxX - x);
  const minD = Math.min(dn, ds, dw, de);
  if (minD === dn) return { side: 'north', rotation: 0, dist: dn };
  if (minD === ds) return { side: 'south', rotation: Math.PI, dist: ds };
  if (minD === dw) return { side: 'west', rotation: Math.PI / 2, dist: dw };
  return { side: 'east', rotation: -Math.PI / 2, dist: de };
}

/**
 * Finds the best unobstructed placement spot inside the room for a new catalog item:
 * Priority 1 (wall-snapping: bookshelves, wardrobes, beds, desks, TVs, sideboards, consoles):
 *   flush parallel against the nearest wall, strictly facing inward perpendicular to the wall.
 * Priority 2 (freestanding: sofas, tables, chairs):
 *   open cleared floor facing cleanly toward the room center.
 */
export function findBestOpenSpot(scene: RoomScene, variant: FurnitureVariant): PlacementSpot {
  const m = computeRoomMetrics(scene);
  if (!m.isClosed || m.widthM < 0.8 || m.depthM < 0.8) {
    return { x: m.centerX, z: m.centerZ, rotation: 0 };
  }

  const others = scene.items.filter(isBlockingItem).map((it) => rotatedBox(it.x, it.z, it.width, it.depth, it.rotation, 0.02));
  const step = 0.25;
  let best: { score: number; spot: PlacementSpot } | null = null;

  const isWallItem = variant.wallSnap || variant.kind === 'tv' || variant.kind === 'tv_console' || variant.kind === 'bed' || variant.kind.startsWith('wardrobe') || variant.kind === 'desk' || variant.kind === 'nightstand';
  const candidateRots = isWallItem
    ? [0, Math.PI, Math.PI / 2, -Math.PI / 2]
    : [0, Math.PI, Math.PI / 2, -Math.PI / 2];

  for (const rot of candidateRots) {
    const c = Math.abs(Math.cos(rot));
    const s = Math.abs(Math.sin(rot));
    const hw = (variant.width * c + variant.depth * s) * 0.5 + 0.08;
    const hd = (variant.width * s + variant.depth * c) * 0.5 + 0.08;
    const fx = Math.sin(rot);
    const fz = Math.cos(rot);
    for (let x = m.minX + hw; x <= m.maxX - hw; x += step) {
      for (let z = m.minZ + hd; z <= m.maxZ - hd; z += step) {
        const test = rotatedBox(x, z, variant.width, variant.depth, rot, 0.01);
        if (others.some((o) => boxesOverlap(test, o))) continue;

        // Compute minimum distance to any other furniture box (bigger = cleaner breathing room!)
        let minClear = 4.0;
        for (const o of others) {
          const dx = Math.max(0, o.minX - test.maxX, test.minX - o.maxX);
          const dz = Math.max(0, o.minZ - test.maxZ, test.minZ - o.maxZ);
          minClear = Math.min(minClear, Math.hypot(dx, dz));
        }

        const wallOrient = getNearestWallOrientation(scene, x, z);
        const wallDist = Math.min(
          x - (m.minX + hw),
          m.maxX - hw - x,
          z - (m.minZ + hd),
          m.maxZ - hd - z
        );

        let score = 0;
        if (isWallItem) {
          // Strict priority: back flush to nearest wall facing perpendicular inward!
          const expectedFx = Math.sin(wallOrient.rotation);
          const expectedFz = Math.cos(wallOrient.rotation);
          const alignDot = fx * expectedFx + fz * expectedFz;
          if (alignDot < 0.85) continue; // Never place facing into a wall or sideways against it!
          score = minClear * 1.4 - wallDist * 2.2;
        } else {
          // Freestanding items prefer breathing room & facing inward toward room center
          const toCx = m.centerX - x;
          const toCz = m.centerZ - z;
          const len = Math.max(0.01, Math.hypot(toCx, toCz));
          const centerDot = (fx * toCx + fz * toCz) / len;
          score = minClear * 2.0 + Math.min(wallDist, 0.8) * 0.6 + centerDot * 0.45;
        }

        if (!best || score > best.score) {
          best = {
            score,
            spot: { x: Number(x.toFixed(3)), z: Number(z.toFixed(3)), rotation: rot },
          };
        }
      }
    }
  }

  return best?.spot ?? { x: m.centerX, z: m.centerZ, rotation: 0 };
}
