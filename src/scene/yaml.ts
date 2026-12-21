import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { CATALOG_MAP } from './catalog';
import { computeRoomMetrics } from './geometry';
import {
  createId,
  ItemKindSchema,
  LightKindSchema,
  LightingMoodSchema,
  RoomCategorySchema,
  RoomSceneSchema,
  UnitSystemSchema,
  type DoorSwing,
  type RoomItem,
  type RoomLight,
  type RoomScene,
} from './schema';

const WALL_ALIASES: Record<string, string> = {
  north: 'w-north',
  south: 'w-south',
  east: 'w-east',
  west: 'w-west',
  'w-north': 'w-north',
  'w-south': 'w-south',
  'w-east': 'w-east',
  'w-west': 'w-west',
};

function parseDims(raw: unknown, expectedCount: 2 | 3): number[] | null {
  if (typeof raw === 'string') {
    const nums = raw
      .toLowerCase()
      .split(/[\sx×,]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (nums.length >= expectedCount) return nums.slice(0, expectedCount);
  }
  if (Array.isArray(raw)) {
    const nums = raw.map(Number).filter((n) => Number.isFinite(n) && n > 0);
    if (nums.length >= expectedCount) return nums.slice(0, expectedCount);
  }
  return null;
}

function parseTuple2(raw: unknown, fallback: [number, number] = [0, 0]): [number, number] {
  if (Array.isArray(raw) && raw.length >= 2) {
    const x = Number(raw[0]);
    const z = Number(raw[1]);
    if (Number.isFinite(x) && Number.isFinite(z)) return [x, z];
  }
  return fallback;
}

/**
 * Converts a RoomScene into a clean, human/AI-readable YAML room definition.
 */
export function roomToYaml(scene: RoomScene): string {
  const m = computeRoomMetrics(scene);
  const reverseWall = (id: string) => id.replace(/^w-/, '');

  const isSimpleRect =
    scene.walls.length === 4 &&
    scene.walls.every((w) => ['w-north', 'w-east', 'w-south', 'w-west'].includes(w.id));

  const doc: Record<string, unknown> = {
    room: {
      name: scene.name,
      ...(scene.description ? { description: scene.description } : {}),
      category: scene.category,
      units: scene.units,
      mood: scene.lightingMood ?? 'day',
      ...(isSimpleRect
        ? { size: `${Number(m.widthM.toFixed(2))} x ${Number(m.depthM.toFixed(2))} x ${Number(scene.ceilingHeight.toFixed(2))}` }
        : {
            ceilingHeight: Number(scene.ceilingHeight.toFixed(2)),
            walls: scene.walls.map((w) => {
              const s = scene.nodes.find((n) => n.id === w.startId);
              const e = scene.nodes.find((n) => n.id === w.endId);
              return {
                id: w.id,
                from: [s?.x ?? 0, s?.z ?? 0],
                to: [e?.x ?? 0, e?.z ?? 0],
                thickness: w.thickness,
                height: w.height,
                finish: w.finishId,
              };
            }),
          }),
      finishes: {
        wall: scene.wallFinishId,
        floor: scene.floorFinishId,
        ceiling: scene.ceilingFinishId,
      },
      openings: scene.openings.map((op) => ({
        type: op.type,
        wall: reverseWall(op.wallId),
        at: Number(op.offset.toFixed(2)),
        size: `${Number(op.width.toFixed(2))} x ${Number(op.height.toFixed(2))}`,
        ...(op.type === 'window' ? { sill: Number(op.sillHeight.toFixed(2)) } : {}),
        ...(op.swing ? { swing: op.swing } : {}),
        ...(op.finishId ? { finish: op.finishId } : {}),
      })),
      lights: (scene.lights ?? []).map((light) => ({
        type: light.kind,
        label: light.label,
        at: [Number(light.x.toFixed(2)), Number(light.z.toFixed(2))],
        height: Number(light.height.toFixed(2)),
        color: light.color,
        intensity: Number(light.intensity.toFixed(2)),
        distance: Number(light.distance.toFixed(2)),
        enabled: light.enabled,
        ...(light.wallId ? { wall: reverseWall(light.wallId) } : {}),
      })),
      furniture: scene.items.map((item) => ({
        kind: item.kind,
        label: item.label,
        ...(item.modelUrl ? { model: item.modelUrl } : {}),
        at: [Number(item.x.toFixed(2)), Number(item.z.toFixed(2))],
        rotate: Math.round(((item.rotation * 180) / Math.PI) % 360),
        size: `${Number(item.width.toFixed(2))} x ${Number(item.depth.toFixed(2))} x ${Number(item.height.toFixed(2))}`,
        ...(item.elevation > 0 ? { elevation: Number(item.elevation.toFixed(2)) } : {}),
        finish: item.finishId,
        ...(item.wallId ? { wall: reverseWall(item.wallId) } : {}),
      })),
    },
  };

  return stringifyYaml(doc, { lineWidth: 100 });
}

export interface YamlParseResult {
  ok: boolean;
  scene?: RoomScene;
  error?: string;
}

/**
 * Parses our clean declarative Room YAML format into a validated RoomScene.
 */
export function yamlToRoom(yamlText: string): YamlParseResult {
  try {
    const raw = parseYaml(yamlText) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: 'YAML document must be an object with a top-level `room:` key.' };
    }
    const r = ((raw.room as Record<string, unknown> | undefined) ?? raw) as Record<string, unknown>;
    const name = String(r.name ?? 'Untitled Room');
    const description = typeof r.description === 'string' ? r.description : undefined;
    const categoryParsed = RoomCategorySchema.safeParse(r.category);
    const category = categoryParsed.success ? categoryParsed.data : 'custom';
    const unitsParsed = UnitSystemSchema.safeParse(r.units);
    const units = unitsParsed.success ? unitsParsed.data : 'm';
    const moodParsed = LightingMoodSchema.safeParse(r.mood ?? r.lightingMood);
    const lightingMood = moodParsed.success ? moodParsed.data : 'day';

    const finishes = (r.finishes as Record<string, unknown> | undefined) ?? {};
    const wallFinishId = String(finishes.wall ?? 'wall-warm-white');
    const floorFinishId = String(finishes.floor ?? 'floor-oak');
    const ceilingFinishId = String(finishes.ceiling ?? 'wall-crisp-white');

    let ceilingHeight = Number(r.ceilingHeight ?? 2.75);
    const nodes: RoomScene['nodes'] = [];
    const walls: RoomScene['walls'] = [];

    const sizeDims = parseDims(r.size, 3) ?? parseDims(r.size, 2);
    if (sizeDims) {
      const w = sizeDims[0];
      const d = sizeDims[1];
      if (sizeDims[2]) ceilingHeight = sizeDims[2];
      const hw = Number((w / 2).toFixed(3));
      const hd = Number((d / 2).toFixed(3));
      nodes.push(
        { id: 'n-nw', x: -hw, z: -hd },
        { id: 'n-ne', x: hw, z: -hd },
        { id: 'n-se', x: hw, z: hd },
        { id: 'n-sw', x: -hw, z: hd }
      );
      walls.push(
        { id: 'w-north', startId: 'n-nw', endId: 'n-ne', thickness: 0.15, height: ceilingHeight, finishId: wallFinishId },
        { id: 'w-east', startId: 'n-ne', endId: 'n-se', thickness: 0.15, height: ceilingHeight, finishId: wallFinishId },
        { id: 'w-south', startId: 'n-se', endId: 'n-sw', thickness: 0.15, height: ceilingHeight, finishId: wallFinishId },
        { id: 'w-west', startId: 'n-sw', endId: 'n-nw', thickness: 0.15, height: ceilingHeight, finishId: wallFinishId }
      );
    } else if (Array.isArray(r.walls)) {
      const findOrMake = (x: number, z: number) => {
        const hit = nodes.find((n) => Math.hypot(n.x - x, n.z - z) < 0.1);
        if (hit) return hit.id;
        const id = createId('n');
        nodes.push({ id, x, z });
        return id;
      };
      for (const rw of r.walls as Array<Record<string, unknown>>) {
        const [fx, fz] = parseTuple2(rw.from);
        const [tx, tz] = parseTuple2(rw.to);
        walls.push({
          id: typeof rw.id === 'string' ? rw.id : createId('w'),
          startId: findOrMake(fx, fz),
          endId: findOrMake(tx, tz),
          thickness: Number(rw.thickness ?? 0.15),
          height: Number(rw.height ?? ceilingHeight),
          finishId: typeof rw.finish === 'string' ? rw.finish : wallFinishId,
        });
      }
    }

    const openings: RoomScene['openings'] = [];
    if (Array.isArray(r.openings)) {
      for (const ro of r.openings as Array<Record<string, unknown>>) {
        const type = ro.type === 'window' ? 'window' : 'door';
        const rawWall = String(ro.wall ?? 'north').toLowerCase();
        const wallId = WALL_ALIASES[rawWall] ?? rawWall;
        const dims = parseDims(ro.size, 2) ?? (type === 'window' ? [1.5, 1.3] : [0.9, 2.1]);
        openings.push({
          id: typeof ro.id === 'string' ? ro.id : createId(type === 'door' ? 'door' : 'win'),
          wallId,
          type,
          offset: Number(ro.at ?? 1.2),
          width: dims[0],
          height: dims[1],
          sillHeight: Number(ro.sill ?? (type === 'window' ? 0.85 : 0)),
          swing: type === 'door' ? ((ro.swing as DoorSwing | undefined) ?? 'left-in') : undefined,
          finishId: typeof ro.finish === 'string' ? ro.finish : type === 'door' ? 'opening-oak' : 'opening-white',
        });
      }
    }

    const lights: RoomLight[] = [];
    if (Array.isArray(r.lights)) {
      for (const rl of r.lights as Array<Record<string, unknown>>) {
        const kindParsed = LightKindSchema.safeParse(rl.type ?? rl.kind);
        const kind = kindParsed.success ? kindParsed.data : 'ceiling_pendant';
        const [x, z] = parseTuple2(rl.at);
        const rawWall = typeof rl.wall === 'string' ? rl.wall.toLowerCase() : undefined;
        lights.push({
          id: typeof rl.id === 'string' ? rl.id : createId('light'),
          kind,
          label: typeof rl.label === 'string' ? rl.label : kind.replace(/_/g, ' '),
          x,
          z,
          height: Number(rl.height ?? (kind === 'floor_lamp' ? 1.5 : kind === 'wall_sconce' ? 1.75 : ceilingHeight - 0.55)),
          color: typeof rl.color === 'string' ? rl.color : kind === 'window_daylight' ? '#fff8eb' : '#ffe4b5',
          intensity: Number(rl.intensity ?? 2.2),
          distance: Number(rl.distance ?? 8.5),
          enabled: typeof rl.enabled === 'boolean' ? rl.enabled : true,
          wallId: rawWall ? WALL_ALIASES[rawWall] ?? rawWall : undefined,
        });
      }
    }

    const items: RoomItem[] = [];
    if (Array.isArray(r.furniture)) {
      for (const rf of r.furniture as Array<Record<string, unknown>>) {
        const hasModel = typeof rf.model === 'string' && rf.model.trim().length > 0;
        const kindParsed = ItemKindSchema.safeParse(hasModel ? 'custom_model' : rf.kind);
        if (!kindParsed.success) {
          return { ok: false, error: `Unknown furniture kind: "${String(rf.kind)}"` };
        }
        const kind = kindParsed.data;
        const def = CATALOG_MAP.get(kind);
        const [x, z] = parseTuple2(rf.at);
        const dims = parseDims(rf.size, 3) ?? [def?.width ?? 1.0, def?.depth ?? 0.6, def?.height ?? 0.8];
        const rawWall = typeof rf.wall === 'string' ? rf.wall.toLowerCase() : undefined;
        const rotDeg = Number(rf.rotate ?? 0);
        items.push({
          id: typeof rf.id === 'string' ? rf.id : createId('item'),
          kind,
          label: typeof rf.label === 'string' ? rf.label : def?.name ?? 'Custom Item',
          x,
          z,
          rotation: Number(((rotDeg * Math.PI) / 180).toFixed(4)),
          width: dims[0],
          depth: dims[1],
          height: dims[2],
          elevation: Number(rf.elevation ?? def?.elevation ?? 0),
          finishId: typeof rf.finish === 'string' ? rf.finish : def?.defaultFinishId ?? 'wood-oak',
          wallId: rawWall ? WALL_ALIASES[rawWall] ?? rawWall : undefined,
          modelUrl: hasModel ? String(rf.model) : undefined,
        });
      }
    }

    const scene = RoomSceneSchema.parse({
      id: `room-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'yaml'}`,
      name,
      description,
      category,
      units,
      ceilingHeight,
      floorFinishId,
      ceilingFinishId,
      wallFinishId,
      lightingMood,
      nodes,
      walls,
      openings,
      items,
      lights,
      revision: 0,
      updatedAt: new Date().toISOString(),
    });

    return { ok: true, scene };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export const SAMPLE_YAML_TEMPLATE = `room:
  name: Sunlit Reading Studio
  category: office
  size: 5.0 x 4.0 x 2.85
  units: m
  mood: evening
  finishes:
    wall: wall-warm-white
    floor: floor-oak
    ceiling: wall-crisp-white
  openings:
    - type: window
      wall: north
      at: 2.5
      size: 2.2 x 1.5
      sill: 0.78
    - type: door
      wall: south
      at: 0.9
      size: 0.92 x 2.15
      swing: left-in
  lights:
    - type: ceiling_pendant
      label: Main Pendant
      at: [0, 0]
      height: 2.25
      color: "#ffe4b5"
      intensity: 2.4
      distance: 9
    - type: floor_lamp
      label: Reading Lamp
      at: [-1.75, -1.25]
      height: 1.48
      color: "#ffd699"
      intensity: 2.0
      distance: 5.5
    - type: window_daylight
      label: North Window Light
      wall: north
      at: [0, -1.8]
      height: 1.8
      color: "#fff8eb"
      intensity: 2.2
      distance: 8
  furniture:
    - kind: custom_model
      label: Modern Armchair
      model: /models/modern_armchair.glb
      at: [-1.25, -0.75]
      rotate: 35
      size: 0.74 x 0.68 x 0.84
    - kind: custom_model
      label: Bookshelf
      model: /models/bookshelf.glb
      at: [1.9, -1.78]
      rotate: 0
      size: 1.0 x 0.34 x 1.85
    - kind: custom_model
      label: Potted Plant
      model: /models/potted_plant.glb
      at: [-2.0, -1.55]
      rotate: 0
      size: 0.56 x 0.56 x 1.24
    - kind: desk
      label: Work Desk
      at: [1.3, 1.55]
      rotate: 180
      size: 1.5 x 0.65 x 0.75
      finish: wood-oak
    - kind: chair
      label: Desk Chair
      at: [1.3, 0.85]
      rotate: 0
      size: 0.56 x 0.56 x 0.82
      finish: fabric-olive
    - kind: rug
      label: Reading Rug
      at: [-1.05, -0.5]
      rotate: 0
      size: 2.2 x 1.6 x 0.015
      finish: fabric-cream
`;
