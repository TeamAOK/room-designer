import { z } from 'zod';

export const UnitSystemSchema = z.enum(['m', 'cm', 'mm', 'ft']);
export type UnitSystem = z.infer<typeof UnitSystemSchema>;

export const Node2DSchema = z.object({
  id: z.string().min(1),
  x: z.number().finite(),
  z: z.number().finite(),
});
export type Node2D = z.infer<typeof Node2DSchema>;

export const WallSchema = z.object({
  id: z.string().min(1),
  startId: z.string().min(1),
  endId: z.string().min(1),
  thickness: z.number().min(0.05).max(0.6).default(0.15),
  height: z.number().min(1.8).max(6).default(2.7),
  finishId: z.string().default('wall-warm-white'),
});
export type Wall = z.infer<typeof WallSchema>;

export const OpeningTypeSchema = z.enum(['door', 'window']);
export type OpeningType = z.infer<typeof OpeningTypeSchema>;

export const DoorSwingSchema = z.enum([
  'left-in',
  'right-in',
  'left-out',
  'right-out',
  'sliding',
]);
export type DoorSwing = z.infer<typeof DoorSwingSchema>;

export const OpeningSchema = z.object({
  id: z.string().min(1),
  wallId: z.string().min(1),
  type: OpeningTypeSchema,
  offset: z.number().min(0), // distance from wall start node to opening center (meters)
  width: z.number().min(0.3).max(4.5),
  height: z.number().min(0.3).max(3.5),
  sillHeight: z.number().min(0).max(2.5).default(0),
  swing: DoorSwingSchema.optional(),
  finishId: z.string().optional(),
});
export type Opening = z.infer<typeof OpeningSchema>;

export const ItemKindSchema = z.enum([
  'wardrobe_hinged',
  'wardrobe_sliding',
  'wardrobe_corner',
  'bed',
  'nightstand',
  'desk',
  'chair',
  'rug',
  'tv',
  'tv_console',
  'sofa',
  'coffee_table',
  'custom_model',
]);
export type ItemKind = z.infer<typeof ItemKindSchema>;

export const RoomItemSchema = z.object({
  id: z.string().min(1),
  kind: ItemKindSchema,
  label: z.string().min(1),
  x: z.number().finite(),
  z: z.number().finite(),
  rotation: z.number().finite().default(0), // radians around Y axis; 0 = front faces +Z
  width: z.number().min(0.15).max(8),
  depth: z.number().min(0.03).max(6),
  height: z.number().min(0.005).max(4.5),
  elevation: z.number().min(0).max(4).default(0),
  finishId: z.string().default('wood-oak'),
  wallId: z.string().optional(),
  modelUrl: z.string().optional(), // URL or /models/*.glb for real 3D models
});
export type RoomItem = z.infer<typeof RoomItemSchema>;

export const LightKindSchema = z.enum([
  'ceiling_pendant',
  'floor_lamp',
  'wall_sconce',
  'spotlight',
  'window_daylight',
]);
export type LightKind = z.infer<typeof LightKindSchema>;

export const RoomLightSchema = z.object({
  id: z.string().min(1),
  kind: LightKindSchema,
  label: z.string().min(1),
  x: z.number().finite(),
  z: z.number().finite(),
  height: z.number().min(0.2).max(6).default(2.4),
  color: z.string().default('#ffe4b5'),
  intensity: z.number().min(0).max(12).default(2.2),
  distance: z.number().min(1).max(20).default(8),
  enabled: z.boolean().default(true),
  wallId: z.string().optional(),
});
export type RoomLight = z.infer<typeof RoomLightSchema>;

export const LightingMoodSchema = z.enum(['day', 'evening', 'night']);
export type LightingMood = z.infer<typeof LightingMoodSchema>;

export const RoomCategorySchema = z.enum([
  'blank',
  'bedroom',
  'living',
  'hall',
  'dining',
  'office',
  'studio',
  'wardrobe',
  'custom',
]);
export type RoomCategory = z.infer<typeof RoomCategorySchema>;

export const RoomSceneSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  category: RoomCategorySchema.default('custom'),
  units: UnitSystemSchema.default('m'),
  ceilingHeight: z.number().min(2).max(7).default(2.7),
  floorFinishId: z.string().default('floor-oak'),
  ceilingFinishId: z.string().default('wall-crisp-white'),
  wallFinishId: z.string().default('wall-warm-white'),
  lightingMood: LightingMoodSchema.default('day'),
  nodes: z.array(Node2DSchema),
  walls: z.array(WallSchema),
  openings: z.array(OpeningSchema),
  items: z.array(RoomItemSchema),
  lights: z.array(RoomLightSchema).default([]),
  revision: z.number().int().min(0).default(0),
  updatedAt: z.string(),
});
export type RoomScene = z.infer<typeof RoomSceneSchema>;

export type ViewMode = '2d' | 'split' | '3d-orbit' | '3d-walk';

export interface CameraTarget {
  position?: [number, number, number];
  lookAt?: [number, number, number];
  focusId?: string;
}

export interface RoomMetrics {
  widthM: number;
  depthM: number;
  heightM: number;
  areaSqM: number;
  perimeterM: number;
  isClosed: boolean;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  wallCount: number;
  openingCount: number;
  itemCount: number;
  polygon: Array<{ x: number; z: number }>;
}

export interface ValidationIssue {
  id: string;
  severity: 'error' | 'warning';
  code: string;
  message: string;
  targetId?: string;
}

export interface ValidationResult {
  valid: boolean;
  metrics: RoomMetrics;
  issues: ValidationIssue[];
}

export function createId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}
