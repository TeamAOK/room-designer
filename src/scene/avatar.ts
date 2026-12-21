import type { RoomItem, RoomScene } from './schema';

export type CameraPerspective = 'first' | 'third-back' | 'third-front';
export type AvatarPose = 'idle' | 'walk' | 'jump' | 'crouch' | 'sit' | 'lie';

export interface InteractableTarget {
  item: RoomItem;
  action: 'sit' | 'lie';
  label: string;
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  yaw: number; // direction avatar faces (Three.js rotation.y where local +Z = forward? No, avatar faces -Z in Three.js camera convention!)
  distance: number;
}

/**
 * Returns the world position & facing yaw for sitting on a chair/sofa or lying on a bed.
 * Convention in this app: furniture front faces local +Z under rotation [0, item.rotation, 0].
 * So furniture forward vector in world XZ is (sin(rot), cos(rot)).
 */
export function getInteractionAnchor(item: RoomItem): InteractableTarget | null {
  const sinR = Math.sin(item.rotation);
  const cosR = Math.cos(item.rotation);

  if (
    item.kind === 'chair' ||
    (item.kind === 'custom_model' && /chair|armchair|stool/i.test(item.label))
  ) {
    const seatHeight = 0.46;
    return {
      item,
      action: 'sit',
      label: `Sit on ${item.label}`,
      anchorX: item.x + sinR * 0.04,
      anchorY: item.elevation + seatHeight,
      anchorZ: item.z + cosR * 0.04,
      yaw: item.rotation,
      distance: 0,
    };
  }

  if (item.kind === 'sofa') {
    const seatHeight = 0.42;
    return {
      item,
      action: 'sit',
      label: `Sit on ${item.label}`,
      anchorX: item.x + sinR * 0.08,
      anchorY: item.elevation + seatHeight,
      anchorZ: item.z + cosR * 0.08,
      yaw: item.rotation,
      distance: 0,
    };
  }

  if (item.kind === 'bed') {
    const mattressTop = 0.49;
    // Lie with head near headboard (-Z local) and feet pointing toward +Z local (forward)
    return {
      item,
      action: 'lie',
      label: `Lie down on ${item.label}`,
      anchorX: item.x - sinR * (item.depth * 0.08),
      anchorY: item.elevation + mattressTop,
      anchorZ: item.z - cosR * (item.depth * 0.08),
      yaw: item.rotation,
      distance: 0,
    };
  }

  return null;
}

export function findNearestInteractable(
  scene: RoomScene,
  playerX: number,
  playerZ: number,
  maxDistance = 2.0
): InteractableTarget | null {
  let best: InteractableTarget | null = null;
  for (const item of scene.items) {
    const anchor = getInteractionAnchor(item);
    if (!anchor) continue;
    const dist = Math.hypot(playerX - item.x, playerZ - item.z);
    // Allow generous reach for larger beds/sofas by subtracting half footprint radius
    const effectiveDist = Math.max(0, dist - Math.min(item.width, item.depth) * 0.35);
    if (effectiveDist <= maxDistance && (!best || effectiveDist < best.distance)) {
      best = { ...anchor, distance: effectiveDist };
    }
  }
  return best;
}

/**
 * Returns the eye Y offset above the player's base Y coordinate for a given pose.
 */
export function getEyeOffsetY(pose: AvatarPose): number {
  switch (pose) {
    case 'crouch':
      return 1.18;
    case 'sit':
      return 0.68; // baseY is seat height (~0.42–0.48), so eye Y ≈ 1.10–1.16m
    case 'lie':
      return 0.24; // baseY is mattress top (~0.49), so eye Y ≈ 0.73m
    default:
      return 1.62;
  }
}

export interface PlayerSnapshot {
  x: number;
  y: number;
  z: number;
  yaw: number; // world yaw where forward is (sin(yaw), cos(yaw))
  pitch: number;
  pose: AvatarPose;
  speed: number;
  isFlying: boolean;
}
