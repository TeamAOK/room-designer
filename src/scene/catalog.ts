import type { DoorSwing, ItemKind } from './schema';

export interface FinishSwatch {
  id: string;
  name: string;
  color: string;
  roughness: number;
  metalness: number;
  category: 'wall' | 'floor' | 'wood' | 'fabric' | 'metal' | 'opening';
}

export const FINISHES: FinishSwatch[] = [
  // Walls & ceilings
  { id: 'wall-warm-white', name: 'Warm Plaster', color: '#f2eee7', roughness: 0.92, metalness: 0.0, category: 'wall' },
  { id: 'wall-crisp-white', name: 'Crisp White', color: '#f8fafc', roughness: 0.9, metalness: 0.0, category: 'wall' },
  { id: 'wall-sand', name: 'Warm Sand', color: '#e6d8c3', roughness: 0.92, metalness: 0.0, category: 'wall' },
  { id: 'wall-sage', name: 'Soft Sage', color: '#c9d4c5', roughness: 0.9, metalness: 0.0, category: 'wall' },
  { id: 'wall-slate', name: 'Misty Slate', color: '#b7c2cd', roughness: 0.9, metalness: 0.0, category: 'wall' },
  { id: 'wall-terracotta', name: 'Clay Blush', color: '#d9b5a6', roughness: 0.92, metalness: 0.0, category: 'wall' },
  { id: 'wall-charcoal', name: 'Graphite Accent', color: '#47515c', roughness: 0.88, metalness: 0.0, category: 'wall' },

  // Floors
  { id: 'floor-oak', name: 'Natural Oak', color: '#c39c6f', roughness: 0.65, metalness: 0.02, category: 'floor' },
  { id: 'floor-walnut', name: 'Dark Walnut', color: '#6b4d35', roughness: 0.58, metalness: 0.04, category: 'floor' },
  { id: 'floor-ash', name: 'Nordic Ash', color: '#d9cdb9', roughness: 0.68, metalness: 0.02, category: 'floor' },
  { id: 'floor-concrete', name: 'Polished Concrete', color: '#9ca3aa', roughness: 0.72, metalness: 0.05, category: 'floor' },
  { id: 'floor-tile', name: 'Warm Limestone', color: '#dfd6c8', roughness: 0.55, metalness: 0.03, category: 'floor' },

  // Woods / laminates (wardrobes, desks, consoles, frames)
  { id: 'wood-oak', name: 'White Oak', color: '#b99364', roughness: 0.55, metalness: 0.03, category: 'wood' },
  { id: 'wood-walnut', name: 'American Walnut', color: '#5b3f2b', roughness: 0.5, metalness: 0.04, category: 'wood' },
  { id: 'wood-matte-white', name: 'Matte White', color: '#eef0f2', roughness: 0.42, metalness: 0.02, category: 'wood' },
  { id: 'wood-greige', name: 'Cashmere Greige', color: '#bfb7ac', roughness: 0.46, metalness: 0.03, category: 'wood' },
  { id: 'wood-charcoal', name: 'Matte Charcoal', color: '#2f353d', roughness: 0.48, metalness: 0.05, category: 'wood' },
  { id: 'wood-sage', name: 'Sage Lacquer', color: '#8f9e8d', roughness: 0.45, metalness: 0.03, category: 'wood' },

  // Fabrics (bed, sofa, rug, chair)
  { id: 'fabric-linen', name: 'Oat Linen', color: '#d8cfc2', roughness: 0.94, metalness: 0.0, category: 'fabric' },
  { id: 'fabric-cream', name: 'Bouclé Cream', color: '#ece7de', roughness: 0.96, metalness: 0.0, category: 'fabric' },
  { id: 'fabric-slate', name: 'Slate Blue', color: '#5f7386', roughness: 0.92, metalness: 0.0, category: 'fabric' },
  { id: 'fabric-olive', name: 'Olive Weave', color: '#6d785e', roughness: 0.94, metalness: 0.0, category: 'fabric' },
  { id: 'fabric-rust', name: 'Terracotta', color: '#b06c53', roughness: 0.94, metalness: 0.0, category: 'fabric' },
  { id: 'fabric-charcoal', name: 'Charcoal Tweed', color: '#3f464e', roughness: 0.92, metalness: 0.0, category: 'fabric' },

  // Metals / electronics / openings
  { id: 'metal-black', name: 'Matte Black', color: '#1b1f24', roughness: 0.35, metalness: 0.72, category: 'metal' },
  { id: 'opening-white', name: 'White Frame', color: '#f3f4f6', roughness: 0.4, metalness: 0.05, category: 'opening' },
  { id: 'opening-oak', name: 'Oak Door', color: '#b28858', roughness: 0.55, metalness: 0.02, category: 'opening' },
  { id: 'opening-black', name: 'Black Aluminum', color: '#272c33', roughness: 0.35, metalness: 0.7, category: 'opening' },
];

export const FINISH_MAP = new Map<string, FinishSwatch>(FINISHES.map((f) => [f.id, f]));

export function getFinish(finishId?: string, fallbackId = 'wood-oak'): FinishSwatch {
  if (finishId && FINISH_MAP.has(finishId)) return FINISH_MAP.get(finishId)!;
  return FINISH_MAP.get(fallbackId) ?? FINISHES[0];
}

export interface CatalogItemDef {
  kind: ItemKind;
  name: string;
  category: 'wardrobes' | 'bedroom' | 'living' | 'workspace' | 'media';
  description: string;
  width: number;
  depth: number;
  height: number;
  elevation: number;
  defaultFinishId: string;
  wallSnap: boolean;
  blocksWalk: boolean;
  color2D: string;
  finishCategory: 'wood' | 'fabric' | 'metal';
}

export const CATALOG: CatalogItemDef[] = [
  {
    kind: 'wardrobe_hinged',
    name: 'Hinged Wardrobe',
    category: 'wardrobes',
    description: 'Full-height modular hinged-door wardrobe',
    width: 1.8,
    depth: 0.6,
    height: 2.2,
    elevation: 0,
    defaultFinishId: 'wood-matte-white',
    wallSnap: true,
    blocksWalk: true,
    color2D: '#d4dbe3',
    finishCategory: 'wood',
  },
  {
    kind: 'wardrobe_sliding',
    name: 'Sliding Wardrobe',
    category: 'wardrobes',
    description: 'Space-saving double sliding-door wardrobe',
    width: 2.2,
    depth: 0.62,
    height: 2.25,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    wallSnap: true,
    blocksWalk: true,
    color2D: '#d5b994',
    finishCategory: 'wood',
  },
  {
    kind: 'wardrobe_corner',
    name: 'Corner Wardrobe',
    category: 'wardrobes',
    description: 'L-shaped corner wardrobe module',
    width: 1.2,
    depth: 1.2,
    height: 2.2,
    elevation: 0,
    defaultFinishId: 'wood-greige',
    wallSnap: true,
    blocksWalk: true,
    color2D: '#cbc4b9',
    finishCategory: 'wood',
  },
  {
    kind: 'bed',
    name: 'Queen Bed',
    category: 'bedroom',
    description: 'Upholstered platform bed with pillows & headboard',
    width: 1.68,
    depth: 2.12,
    height: 0.98,
    elevation: 0,
    defaultFinishId: 'fabric-linen',
    wallSnap: true,
    blocksWalk: true,
    color2D: '#dfd7cb',
    finishCategory: 'fabric',
  },
  {
    kind: 'nightstand',
    name: 'Nightstand',
    category: 'bedroom',
    description: 'Compact bedside table with drawer',
    width: 0.5,
    depth: 0.42,
    height: 0.54,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    wallSnap: true,
    blocksWalk: true,
    color2D: '#caa87f',
    finishCategory: 'wood',
  },
  {
    kind: 'sofa',
    name: '3-Seat Sofa',
    category: 'living',
    description: 'Low-profile modern fabric sofa',
    width: 2.2,
    depth: 0.92,
    height: 0.82,
    elevation: 0,
    defaultFinishId: 'fabric-slate',
    wallSnap: false,
    blocksWalk: true,
    color2D: '#8ea0b2',
    finishCategory: 'fabric',
  },
  {
    kind: 'coffee_table',
    name: 'Coffee Table',
    category: 'living',
    description: 'Low rectangular lounge table',
    width: 1.2,
    depth: 0.6,
    height: 0.4,
    elevation: 0,
    defaultFinishId: 'wood-walnut',
    wallSnap: false,
    blocksWalk: true,
    color2D: '#a5896e',
    finishCategory: 'wood',
  },
  {
    kind: 'rug',
    name: 'Area Rug',
    category: 'living',
    description: 'Flat woven area rug (walkable)',
    width: 2.4,
    depth: 1.6,
    height: 0.015,
    elevation: 0,
    defaultFinishId: 'fabric-cream',
    wallSnap: false,
    blocksWalk: false,
    color2D: '#e5dfd4',
    finishCategory: 'fabric',
  },
  {
    kind: 'desk',
    name: 'Study Desk',
    category: 'workspace',
    description: 'Clean-line writing or workstation desk',
    width: 1.4,
    depth: 0.65,
    height: 0.75,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    wallSnap: true,
    blocksWalk: true,
    color2D: '#caa87f',
    finishCategory: 'wood',
  },
  {
    kind: 'chair',
    name: 'Accent / Desk Chair',
    category: 'workspace',
    description: 'Modern cushioned chair',
    width: 0.56,
    depth: 0.56,
    height: 0.82,
    elevation: 0,
    defaultFinishId: 'fabric-olive',
    wallSnap: false,
    blocksWalk: true,
    color2D: '#9da892',
    finishCategory: 'fabric',
  },
  {
    kind: 'tv',
    name: 'Smart TV (55")',
    category: 'media',
    description: 'Slim flat-screen TV (stand or wall-mounted via elevation)',
    width: 1.24,
    depth: 0.08,
    height: 0.72,
    elevation: 1.05,
    defaultFinishId: 'metal-black',
    wallSnap: true,
    blocksWalk: false,
    color2D: '#252b33',
    finishCategory: 'metal',
  },
  {
    kind: 'tv_console',
    name: 'TV Media Console',
    category: 'media',
    description: 'Low media credenza cabinet',
    width: 1.8,
    depth: 0.42,
    height: 0.52,
    elevation: 0,
    defaultFinishId: 'wood-walnut',
    wallSnap: true,
    blocksWalk: true,
    color2D: '#8a6f57',
    finishCategory: 'wood',
  },
  {
    kind: 'custom_model',
    name: 'Imported 3D Model',
    category: 'living',
    description: 'Custom .glb / .gltf 3D furniture model',
    width: 0.9,
    depth: 0.7,
    height: 0.85,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    wallSnap: false,
    blocksWalk: true,
    color2D: '#c7d2fe',
    finishCategory: 'wood',
  },
];

export const CATALOG_MAP = new Map<ItemKind, CatalogItemDef>(
  CATALOG.map((item) => [item.kind, item])
);

export const DOOR_DEFAULTS = {
  type: 'door' as const,
  width: 0.9,
  height: 2.1,
  sillHeight: 0,
  swing: 'left-in' as DoorSwing,
  finishId: 'opening-oak',
};

export const WINDOW_DEFAULTS = {
  type: 'window' as const,
  width: 1.5,
  height: 1.3,
  sillHeight: 0.88,
  finishId: 'opening-white',
};

export const DEFAULT_WALL_THICKNESS = 0.15;
export const DEFAULT_WALL_HEIGHT = 2.7;
