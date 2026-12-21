import { computeRoomMetrics } from '../scene/geometry';
import type { RoomScene } from '../scene/schema';

const LOCAL_KEY = 'room_designer_saved_rooms_v1';

export interface SavedRoomSummary {
  id: string;
  name: string;
  updatedAt: string;
  source: 'bridge' | 'local';
  widthM: number;
  depthM: number;
  heightM: number;
  areaSqM: number;
  itemCount: number;
  openingCount: number;
  scene?: RoomScene;
}

function readLocalMap(): Record<string, RoomScene> {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as Record<string, RoomScene>) : {};
  } catch {
    return {};
  }
}

function writeLocalMap(map: Record<string, RoomScene>) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function safeSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '') || `room-${Date.now()}`;
}

export async function listSavedRooms(): Promise<SavedRoomSummary[]> {
  const results: SavedRoomSummary[] = [];
  const seen = new Set<string>();

  try {
    const res = await fetch('/api/rooms');
    if (res.ok) {
      const data = (await res.json()) as {
        rooms: Array<{
          id: string;
          name: string;
          updatedAt: string;
          metrics: {
            widthM: number;
            depthM: number;
            heightM: number;
            areaSqM: number;
            itemCount: number;
            openingCount: number;
          };
        }>;
      };
      for (const r of data.rooms) {
        seen.add(r.id);
        results.push({
          id: r.id,
          name: r.name,
          updatedAt: r.updatedAt,
          source: 'bridge',
          widthM: r.metrics.widthM,
          depthM: r.metrics.depthM,
          heightM: r.metrics.heightM,
          areaSqM: r.metrics.areaSqM,
          itemCount: r.metrics.itemCount,
          openingCount: r.metrics.openingCount,
        });
      }
    }
  } catch {
    // bridge offline; fall through to localStorage
  }

  const localMap = readLocalMap();
  for (const [id, scene] of Object.entries(localMap)) {
    if (seen.has(id)) continue;
    const m = computeRoomMetrics(scene);
    results.push({
      id,
      name: scene.name,
      updatedAt: scene.updatedAt,
      source: 'local',
      widthM: m.widthM,
      depthM: m.depthM,
      heightM: m.heightM,
      areaSqM: m.areaSqM,
      itemCount: m.itemCount,
      openingCount: m.openingCount,
      scene,
    });
  }

  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveRoomSnapshot(scene: RoomScene, customName?: string): Promise<{ id: string; source: 'bridge' | 'local' }> {
  const id = safeSlug(customName ?? scene.name);
  const updated: RoomScene = {
    ...scene,
    id: scene.id.startsWith('room-') ? scene.id : `room-${id}`,
    name: customName?.trim() || scene.name,
    updatedAt: new Date().toISOString(),
  };

  // Always save locally as resilient fallback
  const localMap = readLocalMap();
  localMap[id] = updated;
  writeLocalMap(localMap);

  try {
    const res = await fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) {
      return { id, source: 'bridge' };
    }
  } catch {
    // standalone browser mode
  }
  return { id, source: 'local' };
}

export async function loadRoomSnapshot(id: string, source: 'bridge' | 'local'): Promise<RoomScene | null> {
  if (source === 'bridge') {
    try {
      const res = await fetch('/api/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (res.ok) {
        const data = (await res.json()) as { scene: RoomScene };
        return data.scene;
      }
    } catch {
      // fall back to local copy
    }
  }
  const localMap = readLocalMap();
  return localMap[id] ?? null;
}

export function deleteLocalRoom(id: string) {
  const localMap = readLocalMap();
  delete localMap[id];
  writeLocalMap(localMap);
}
