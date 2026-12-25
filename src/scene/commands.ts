import {
  CATALOG_MAP,
  DEFAULT_WALL_HEIGHT,
  DEFAULT_WALL_THICKNESS,
  DOOR_DEFAULTS,
  WINDOW_DEFAULTS,
} from './catalog';
import {
  aabbOverlap,
  clampOpeningOffset,
  computeRoomMetrics,
  findNearestWall,
  getAllWallGeometries,
  getItemAABB,
  getNodeMap,
  getOpeningWorldCenter,
  getWallGeometry,
  isItemBlockingWalk,
} from './geometry';
import {
  createId,
  RoomSceneSchema,
  type DoorSwing,
  type ItemKind,
  type LightingMood,
  type LightKind,
  type Opening,
  type OpeningType,
  type RoomItem,
  type RoomLight,
  type RoomScene,
  type UnitSystem,
  type ValidationIssue,
  type ValidationResult,
} from './schema';

export type RoomOp =
  | { type: 'set_scene'; scene: RoomScene }
  | {
      type: 'set_meta';
      name?: string;
      description?: string;
      units?: UnitSystem;
      ceilingHeight?: number;
      floorFinishId?: string;
      ceilingFinishId?: string;
      wallFinishId?: string;
      lightingMood?: LightingMood;
      applyWallFinishToAll?: boolean;
    }
  | {
      type: 'set_rect_room';
      width: number;
      depth: number;
      height?: number;
      wallThickness?: number;
      clearItems?: boolean;
    }
  | {
      type: 'add_wall';
      startX: number;
      startZ: number;
      endX: number;
      endZ: number;
      thickness?: number;
      height?: number;
      finishId?: string;
    }
  | { type: 'move_node'; nodeId: string; x: number; z: number }
  | { type: 'move_wall'; wallId: string; dx: number; dz: number }
  | {
      type: 'update_wall';
      wallId: string;
      thickness?: number;
      height?: number;
      finishId?: string;
    }
  | { type: 'delete_wall'; wallId: string }
  | {
      type: 'add_opening';
      id?: string;
      wallId: string;
      openingType: OpeningType;
      offset?: number;
      width?: number;
      height?: number;
      sillHeight?: number;
      swing?: DoorSwing;
      finishId?: string;
    }
  | {
      type: 'update_opening';
      openingId: string;
      offset?: number;
      width?: number;
      height?: number;
      sillHeight?: number;
      swing?: DoorSwing;
      finishId?: string;
      wallId?: string;
    }
  | { type: 'delete_opening'; openingId: string }
  | {
      type: 'add_item';
      id?: string;
      kind: ItemKind;
      label?: string;
      x: number;
      z: number;
      rotation?: number;
      width?: number;
      depth?: number;
      height?: number;
      elevation?: number;
      finishId?: string;
      wallId?: string;
      modelUrl?: string;
      snapToWall?: boolean;
    }
  | {
      type: 'update_item';
      itemId: string;
      patch: Partial<Omit<RoomItem, 'id'>>;
    }
  | { type: 'delete_item'; itemId: string }
  | {
      type: 'add_light';
      id?: string;
      kind: LightKind;
      label?: string;
      x: number;
      z: number;
      height?: number;
      color?: string;
      intensity?: number;
      distance?: number;
      enabled?: boolean;
      wallId?: string;
    }
  | {
      type: 'update_light';
      lightId: string;
      patch: Partial<Omit<RoomLight, 'id'>>;
    }
  | { type: 'delete_light'; lightId: string }
  | { type: 'clear_room' };

export interface ApplyOpResult {
  scene: RoomScene;
  warnings: string[];
  error?: string;
  createdId?: string;
}

function findOrCreateNode(
  nodes: RoomScene['nodes'],
  x: number,
  z: number,
  mergeDist = 0.14
): { id: string; nodes: RoomScene['nodes'] } {
  const rx = Number(x.toFixed(4));
  const rz = Number(z.toFixed(4));
  const existing = nodes.find((n) => Math.hypot(n.x - rx, n.z - rz) <= mergeDist);
  if (existing) return { id: existing.id, nodes };
  const id = createId('n');
  return { id, nodes: [...nodes, { id, x: rx, z: rz }] };
}

function pruneOrphanNodes(scene: RoomScene): RoomScene['nodes'] {
  const used = new Set<string>();
  for (const w of scene.walls) {
    used.add(w.startId);
    used.add(w.endId);
  }
  return scene.nodes.filter((n) => used.has(n.id));
}

function clampAllOpenings(scene: RoomScene): RoomScene {
  const nodeMap = getNodeMap(scene);
  const nextOpenings = scene.openings
    .map((op) => {
      const wall = scene.walls.find((w) => w.id === op.wallId);
      if (!wall) return null;
      const geom = getWallGeometry(wall, nodeMap);
      if (!geom) return null;
      const width = Math.min(op.width, Math.max(0.35, geom.length - 0.16));
      const offset = clampOpeningOffset(geom.length, width, op.offset);
      const height = Math.min(op.height, Math.max(0.3, wall.height - op.sillHeight - 0.05));
      return { ...op, width: Number(width.toFixed(3)), offset, height: Number(height.toFixed(3)) };
    })
    .filter((o): o is Opening => Boolean(o));
  return { ...scene, openings: nextOpenings };
}

function bump(scene: RoomScene): RoomScene {
  return {
    ...scene,
    revision: scene.revision + 1,
    updatedAt: new Date().toISOString(),
  };
}

export function applyRoomOp(current: RoomScene, op: RoomOp): ApplyOpResult {
  const warnings: string[] = [];

  try {
    switch (op.type) {
      case 'set_scene': {
        const parsed = RoomSceneSchema.parse(op.scene);
        return { scene: clampAllOpenings(bump(parsed)), warnings };
      }

      case 'set_meta': {
        const nextHeight = op.ceilingHeight ?? current.ceilingHeight;
        const walls = current.walls.map((w) => ({
          ...w,
          height: op.ceilingHeight !== undefined ? nextHeight : w.height,
          finishId: op.applyWallFinishToAll && op.wallFinishId ? op.wallFinishId : w.finishId,
        }));
        const next: RoomScene = {
          ...current,
          name: op.name ?? current.name,
          description: op.description ?? current.description,
          units: op.units ?? current.units,
          ceilingHeight: nextHeight,
          floorFinishId: op.floorFinishId ?? current.floorFinishId,
          ceilingFinishId: op.ceilingFinishId ?? current.ceilingFinishId,
          wallFinishId: op.wallFinishId ?? current.wallFinishId,
          lightingMood: op.lightingMood ?? current.lightingMood,
          walls,
        };
        return { scene: clampAllOpenings(bump(next)), warnings };
      }

      case 'set_rect_room': {
        const width = Math.max(1.2, Math.min(20, op.width));
        const depth = Math.max(1.2, Math.min(20, op.depth));
        const height = Math.max(2.0, Math.min(6.0, op.height ?? current.ceilingHeight));
        const thickness = Math.max(0.08, Math.min(0.45, op.wallThickness ?? DEFAULT_WALL_THICKNESS));
        const hw = Number((width / 2).toFixed(3));
        const hd = Number((depth / 2).toFixed(3));
        const nodes = [
          { id: 'n-nw', x: -hw, z: -hd },
          { id: 'n-ne', x: hw, z: -hd },
          { id: 'n-se', x: hw, z: hd },
          { id: 'n-sw', x: -hw, z: hd },
        ];
        const walls = [
          { id: 'w-north', startId: 'n-nw', endId: 'n-ne', thickness, height, finishId: current.wallFinishId },
          { id: 'w-east', startId: 'n-ne', endId: 'n-se', thickness, height, finishId: current.wallFinishId },
          { id: 'w-south', startId: 'n-se', endId: 'n-sw', thickness, height, finishId: current.wallFinishId },
          { id: 'w-west', startId: 'n-sw', endId: 'n-nw', thickness, height, finishId: current.wallFinishId },
        ];
        const next: RoomScene = {
          ...current,
          ceilingHeight: height,
          nodes,
          walls,
          openings: op.clearItems ? [] : current.openings.filter((o) => walls.some((w) => w.id === o.wallId)),
          items: op.clearItems ? [] : current.items,
        };
        return { scene: clampAllOpenings(bump(next)), warnings };
      }

      case 'add_wall': {
        if (Math.hypot(op.endX - op.startX, op.endZ - op.startZ) < 0.2) {
          return { scene: current, warnings, error: 'Wall length must be at least 0.20 m.' };
        }
        const s = findOrCreateNode(current.nodes, op.startX, op.startZ);
        const e = findOrCreateNode(s.nodes, op.endX, op.endZ);
        if (s.id === e.id) {
          return { scene: current, warnings, error: 'Wall start and end cannot be the same point.' };
        }
        const wallId = createId('w');
        const wall = {
          id: wallId,
          startId: s.id,
          endId: e.id,
          thickness: op.thickness ?? DEFAULT_WALL_THICKNESS,
          height: op.height ?? current.ceilingHeight ?? DEFAULT_WALL_HEIGHT,
          finishId: op.finishId ?? current.wallFinishId,
        };
        return {
          scene: bump({
            ...current,
            nodes: e.nodes,
            walls: [...current.walls, wall],
          }),
          warnings,
          createdId: wallId,
        };
      }

      case 'move_node': {
        const nodes = current.nodes.map((n) =>
          n.id === op.nodeId ? { ...n, x: Number(op.x.toFixed(4)), z: Number(op.z.toFixed(4)) } : n
        );
        return { scene: clampAllOpenings(bump({ ...current, nodes })), warnings };
      }

      case 'move_wall': {
        const wall = current.walls.find((w) => w.id === op.wallId);
        if (!wall) return { scene: current, warnings, error: `Wall not found: ${op.wallId}` };
        const nodes = current.nodes.map((n) => {
          if (n.id === wall.startId || n.id === wall.endId) {
            return {
              ...n,
              x: Number((n.x + op.dx).toFixed(4)),
              z: Number((n.z + op.dz).toFixed(4)),
            };
          }
          return n;
        });
        return { scene: clampAllOpenings(bump({ ...current, nodes })), warnings };
      }

      case 'update_wall': {
        const walls = current.walls.map((w) =>
          w.id === op.wallId
            ? {
                ...w,
                thickness: op.thickness ?? w.thickness,
                height: op.height ?? w.height,
                finishId: op.finishId ?? w.finishId,
              }
            : w
        );
        return { scene: clampAllOpenings(bump({ ...current, walls })), warnings };
      }

      case 'delete_wall': {
        const walls = current.walls.filter((w) => w.id !== op.wallId);
        const openings = current.openings.filter((o) => o.wallId !== op.wallId);
        const nodes = pruneOrphanNodes({ ...current, walls });
        return { scene: bump({ ...current, walls, openings, nodes }), warnings };
      }

      case 'add_opening': {
        const wall = current.walls.find((w) => w.id === op.wallId);
        if (!wall) return { scene: current, warnings, error: `Wall not found: ${op.wallId}` };
        const nodeMap = getNodeMap(current);
        const geom = getWallGeometry(wall, nodeMap);
        if (!geom) return { scene: current, warnings, error: 'Wall geometry invalid.' };
        const defaults = op.openingType === 'door' ? DOOR_DEFAULTS : WINDOW_DEFAULTS;
        const width = Math.min(op.width ?? defaults.width, Math.max(0.35, geom.length - 0.16));
        const sillHeight = op.sillHeight ?? defaults.sillHeight;
        const height = Math.min(op.height ?? defaults.height, Math.max(0.3, wall.height - sillHeight - 0.05));
        const offset = clampOpeningOffset(geom.length, width, op.offset ?? geom.length / 2);
        const id = op.id ?? createId(op.openingType === 'door' ? 'door' : 'win');
        const opening: Opening = {
          id,
          wallId: wall.id,
          type: op.openingType,
          offset,
          width: Number(width.toFixed(3)),
          height: Number(height.toFixed(3)),
          sillHeight: Number(sillHeight.toFixed(3)),
          swing: op.openingType === 'door' ? (op.swing ?? DOOR_DEFAULTS.swing) : undefined,
          finishId: op.finishId ?? defaults.finishId,
        };
        return {
          scene: bump({ ...current, openings: [...current.openings, opening] }),
          warnings,
          createdId: id,
        };
      }

      case 'update_opening': {
        const existing = current.openings.find((o) => o.id === op.openingId);
        if (!existing) return { scene: current, warnings, error: `Opening not found: ${op.openingId}` };
        const openings = current.openings.map((o) =>
          o.id === op.openingId
            ? {
                ...o,
                wallId: op.wallId ?? o.wallId,
                offset: op.offset ?? o.offset,
                width: op.width ?? o.width,
                height: op.height ?? o.height,
                sillHeight: op.sillHeight ?? o.sillHeight,
                swing: op.swing ?? o.swing,
                finishId: op.finishId ?? o.finishId,
              }
            : o
        );
        return { scene: clampAllOpenings(bump({ ...current, openings })), warnings };
      }

      case 'delete_opening': {
        return {
          scene: bump({
            ...current,
            openings: current.openings.filter((o) => o.id !== op.openingId),
          }),
          warnings,
        };
      }

      case 'add_item': {
        const def = CATALOG_MAP.get(op.kind);
        if (!def) return { scene: current, warnings, error: `Unknown catalog item: ${op.kind}` };
        const width = op.width ?? def.width;
        const depth = op.depth ?? def.depth;
        const height = op.height ?? def.height;
        const elevation = op.elevation ?? def.elevation;
        let x = op.x;
        let z = op.z;
        let rotation = op.rotation ?? 0;
        let wallId = op.wallId;

        if (op.snapToWall && current.walls.length > 0) {
          const hit = findNearestWall(current, x, z, 2.5);
          if (hit) {
            wallId = hit.geom.wall.id;
            const offsetDist = hit.geom.wall.thickness / 2 + depth / 2 + 0.005;
            x = hit.projection.projX + hit.geom.normalX * offsetDist;
            z = hit.projection.projZ + hit.geom.normalZ * offsetDist;
            // Item front (+Z local) should align with inward normal
            rotation = Math.atan2(hit.geom.normalX, hit.geom.normalZ);
          }
        }

        const id = op.id ?? createId('item');
        const item: RoomItem = {
          id,
          kind: op.kind,
          label: op.label ?? def.name,
          x: Number(x.toFixed(3)),
          z: Number(z.toFixed(3)),
          rotation: Number(rotation.toFixed(4)),
          width: Number(width.toFixed(3)),
          depth: Number(depth.toFixed(3)),
          height: Number(height.toFixed(3)),
          elevation: Number(elevation.toFixed(3)),
          finishId: op.finishId ?? def.defaultFinishId,
          wallId,
          ...(op.modelUrl ? { modelUrl: op.modelUrl } : {}),
        };
        return {
          scene: bump({ ...current, items: [...current.items, item] }),
          warnings,
          createdId: id,
        };
      }

      case 'update_item': {
        const exists = current.items.some((i) => i.id === op.itemId);
        if (!exists) return { scene: current, warnings, error: `Item not found: ${op.itemId}` };
        const items = current.items.map((item) => {
          if (item.id !== op.itemId) return item;
          const next = {
            ...item,
            ...op.patch,
            x: op.patch.x !== undefined ? Number(op.patch.x.toFixed(3)) : item.x,
            z: op.patch.z !== undefined ? Number(op.patch.z.toFixed(3)) : item.z,
            width: op.patch.width !== undefined ? Math.max(0.2, Number(op.patch.width.toFixed(3))) : item.width,
            depth: op.patch.depth !== undefined ? Math.max(0.03, Number(op.patch.depth.toFixed(3))) : item.depth,
            height: op.patch.height !== undefined ? Math.max(0.01, Number(op.patch.height.toFixed(3))) : item.height,
            elevation: op.patch.elevation !== undefined ? Math.max(0, Number(op.patch.elevation.toFixed(3))) : item.elevation,
          };
          // Clear modelUrl cleanly when swapping from custom_model back to parametric kind
          if (op.patch.kind && op.patch.kind !== 'custom_model') {
            delete next.modelUrl;
          }
          return next;
        });
        return { scene: bump({ ...current, items }), warnings };
      }

      case 'delete_item': {
        return {
          scene: bump({
            ...current,
            items: current.items.filter((i) => i.id !== op.itemId),
          }),
          warnings,
        };
      }

      case 'add_light': {
        const id = op.id ?? createId('light');
        const light: RoomLight = {
          id,
          kind: op.kind,
          label: op.label ?? op.kind.replace(/_/g, ' '),
          x: Number(op.x.toFixed(3)),
          z: Number(op.z.toFixed(3)),
          height: Number((op.height ?? (op.kind === 'floor_lamp' ? 1.48 : op.kind === 'wall_sconce' ? 1.75 : current.ceilingHeight - 0.55)).toFixed(3)),
          color: op.color ?? (op.kind === 'window_daylight' ? '#fff8eb' : '#ffe4b5'),
          intensity: op.intensity ?? 2.2,
          distance: op.distance ?? 8.5,
          enabled: op.enabled ?? true,
          wallId: op.wallId,
        };
        return {
          scene: bump({
            ...current,
            lights: [...(current.lights ?? []), light],
          }),
          warnings,
          createdId: id,
        };
      }

      case 'update_light': {
        const lights = (current.lights ?? []).map((l) =>
          l.id === op.lightId ? { ...l, ...op.patch } : l
        );
        return { scene: bump({ ...current, lights }), warnings };
      }

      case 'delete_light': {
        return {
          scene: bump({
            ...current,
            lights: (current.lights ?? []).filter((l) => l.id !== op.lightId),
          }),
          warnings,
        };
      }

      case 'clear_room': {
        return {
          scene: bump({
            ...current,
            name: 'Blank Slate',
            category: 'blank',
            nodes: [],
            walls: [],
            openings: [],
            items: [],
            lights: [],
          }),
          warnings,
        };
      }
    }
  } catch (err) {
    return {
      scene: current,
      warnings,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function validateRoom(scene: RoomScene): ValidationResult {
  const metrics = computeRoomMetrics(scene);
  const issues: ValidationIssue[] = [];
  const geoms = getAllWallGeometries(scene);

  if (scene.walls.length > 0 && !metrics.isClosed) {
    issues.push({
      id: 'loop-open',
      severity: 'warning',
      code: 'ROOM_NOT_CLOSED',
      message: 'Walls do not form a closed loop yet — floor area cannot be calculated.',
    });
  }

  for (const geom of geoms) {
    if (geom.length < 0.4) {
      issues.push({
        id: `short-${geom.wall.id}`,
        severity: 'warning',
        code: 'WALL_TOO_SHORT',
        message: `Wall ${geom.wall.id} is very short (${geom.length.toFixed(2)} m).`,
        targetId: geom.wall.id,
      });
    }

    // Check overlapping openings on same wall
    const onWall = scene.openings
      .filter((o) => o.wallId === geom.wall.id)
      .sort((a, b) => a.offset - b.offset);
    for (let i = 0; i < onWall.length - 1; i++) {
      const a = onWall[i];
      const b = onWall[i + 1];
      const gap = b.offset - b.width / 2 - (a.offset + a.width / 2);
      if (gap < 0.05) {
        issues.push({
          id: `overlap-${a.id}-${b.id}`,
          severity: 'error',
          code: 'OPENING_OVERLAP',
          message: `Openings ${a.id} and ${b.id} overlap or are too close on wall ${geom.wall.id}.`,
          targetId: a.id,
        });
      }
    }
  }

  // Check overlapping solid furniture items
  const solids = scene.items.filter(isItemBlockingWalk);
  for (let i = 0; i < solids.length; i++) {
    const a = solids[i];
    const boxA = getItemAABB(a);
    for (let j = i + 1; j < solids.length; j++) {
      const b = solids[j];
      const boxB = getItemAABB(b);
      if (aabbOverlap(boxA, boxB, 0.04)) {
        issues.push({
          id: `item-overlap-${a.id}-${b.id}`,
          severity: 'warning',
          code: 'ITEM_OVERLAP',
          message: `"${a.label}" overlaps "${b.label}".`,
          targetId: a.id,
        });
      }
    }
  }

  // Check door swing zone clearance
  for (const op of scene.openings) {
    if (op.type !== 'door' || op.swing === 'sliding') continue;
    const geom = geoms.find((g) => g.wall.id === op.wallId);
    if (!geom) continue;
    const center = getOpeningWorldCenter(geom, op);
    const clearance = {
      minX: Math.min(center.x, center.x + geom.normalX * op.width) - op.width * 0.35,
      maxX: Math.max(center.x, center.x + geom.normalX * op.width) + op.width * 0.35,
      minZ: Math.min(center.z, center.z + geom.normalZ * op.width) - op.width * 0.35,
      maxZ: Math.max(center.z, center.z + geom.normalZ * op.width) + op.width * 0.35,
    };
    for (const item of solids) {
      if (aabbOverlap(clearance, getItemAABB(item), 0.08)) {
        issues.push({
          id: `door-block-${op.id}-${item.id}`,
          severity: 'warning',
          code: 'DOOR_CLEARANCE',
          message: `"${item.label}" may obstruct door ${op.id} clearance.`,
          targetId: item.id,
        });
      }
    }
  }

  return {
    valid: issues.every((i) => i.severity !== 'error'),
    metrics,
    issues,
  };
}
