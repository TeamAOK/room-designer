import type { RoomOp } from './commands';
import type { ItemKind, RoomItem } from './schema';

export type VariantGroup = 'beds' | 'sofas' | 'tables' | 'wardrobes' | 'chairs' | 'media';

export interface VariantGroupMeta {
  id: VariantGroup;
  label: string;
}

export const VARIANT_GROUPS: VariantGroupMeta[] = [
  { id: 'beds', label: 'Beds' },
  { id: 'sofas', label: 'Sofas' },
  { id: 'tables', label: 'Tables' },
  { id: 'wardrobes', label: 'Wardrobes' },
  { id: 'chairs', label: 'Chairs' },
  { id: 'media', label: 'Media & Storage' },
];

export interface FurnitureVariant {
  id: string;
  sku: string;
  group: VariantGroup;
  name: string;
  description: string;
  kind: ItemKind;
  width: number;
  depth: number;
  height: number;
  elevation: number;
  defaultFinishId: string;
  finishCategory: 'wood' | 'fabric' | 'metal';
  wallSnap: boolean;
  modelUrl?: string;
  is3DModel?: boolean;
  thumbnail?: string;
}

export function variantThumb(id: string): string {
  return `/tour/thumbs/${id}.webp`;
}

export const FURNITURE_VARIANTS: FurnitureVariant[] = [
  // Beds
  {
    id: 'bed-queen-linen',
    sku: 'BED-QN-01',
    group: 'beds',
    name: 'Upholstered Queen Bed',
    description: 'Padded headboard with linen platform frame',
    kind: 'bed',
    width: 1.68,
    depth: 2.12,
    height: 1.0,
    elevation: 0,
    defaultFinishId: 'fabric-linen',
    finishCategory: 'fabric',
    wallSnap: true,
  },
  {
    id: 'bed-king-suite',
    sku: 'BED-KG-02',
    group: 'beds',
    name: 'King Suite Bed',
    description: 'Wide low-profile suite frame with bouclé weave',
    kind: 'bed',
    width: 1.98,
    depth: 2.18,
    height: 1.08,
    elevation: 0,
    defaultFinishId: 'fabric-cream',
    finishCategory: 'fabric',
    wallSnap: true,
  },
  {
    id: 'bed-single-compact',
    sku: 'BED-SG-03',
    group: 'beds',
    name: 'Compact Single Bed',
    description: 'Space-saving single bed for kids or guest rooms',
    kind: 'bed',
    width: 1.06,
    depth: 2.0,
    height: 0.92,
    elevation: 0,
    defaultFinishId: 'fabric-slate',
    finishCategory: 'fabric',
    wallSnap: true,
  },
  {
    id: 'bed-platform-charcoal',
    sku: 'BED-PL-04',
    group: 'beds',
    name: 'Charcoal Platform Bed',
    description: 'Minimalist tailored frame with crisp silhouette',
    kind: 'bed',
    width: 1.62,
    depth: 2.08,
    height: 0.88,
    elevation: 0,
    defaultFinishId: 'fabric-charcoal',
    finishCategory: 'fabric',
    wallSnap: true,
  },

  // Sofas
  {
    id: 'sofa-slate-3seat',
    sku: 'SOF-3S-01',
    group: 'sofas',
    name: 'Slate 3-Seat Sofa',
    description: 'Modern structured sofa for living spaces',
    kind: 'sofa',
    width: 2.2,
    depth: 0.92,
    height: 0.82,
    elevation: 0,
    defaultFinishId: 'fabric-slate',
    finishCategory: 'fabric',
    wallSnap: false,
  },
  {
    id: 'sofa-boucle-lounge',
    sku: 'SOF-LG-02',
    group: 'sofas',
    name: 'Grand Bouclé Sofa',
    description: 'Deep cushioned lounge sofa in soft cream',
    kind: 'sofa',
    width: 2.65,
    depth: 1.0,
    height: 0.84,
    elevation: 0,
    defaultFinishId: 'fabric-cream',
    finishCategory: 'fabric',
    wallSnap: false,
  },
  {
    id: 'sofa-loveseat-2seat',
    sku: 'SOF-2S-03',
    group: 'sofas',
    name: 'Compact 2-Seat Loveseat',
    description: 'Warm terracotta weave for studios & reading nooks',
    kind: 'sofa',
    width: 1.65,
    depth: 0.86,
    height: 0.8,
    elevation: 0,
    defaultFinishId: 'fabric-rust',
    finishCategory: 'fabric',
    wallSnap: false,
  },

  // Tables
  {
    id: 'table-coffee-walnut',
    sku: 'TBL-CF-01',
    group: 'tables',
    name: 'Walnut Coffee Table',
    description: 'Low rectangular lounge coffee table',
    kind: 'coffee_table',
    width: 1.2,
    depth: 0.6,
    height: 0.4,
    elevation: 0,
    defaultFinishId: 'wood-walnut',
    finishCategory: 'wood',
    wallSnap: false,
  },
  {
    id: 'table-dining-oak',
    sku: 'TBL-DN-02',
    group: 'tables',
    name: 'Oak Dining Table (3D)',
    description: 'Solid oak 6-seat dining table (.glb)',
    kind: 'custom_model',
    modelUrl: '/models/dining_table.glb',
    is3DModel: true,
    width: 1.9,
    depth: 0.96,
    height: 0.76,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    finishCategory: 'wood',
    wallSnap: false,
  },
  {
    id: 'table-study-desk',
    sku: 'TBL-DK-03',
    group: 'tables',
    name: 'Study / Work Desk',
    description: 'Clean-line oak writing desk',
    kind: 'desk',
    width: 1.4,
    depth: 0.65,
    height: 0.75,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    finishCategory: 'wood',
    wallSnap: true,
  },
  {
    id: 'table-nightstand',
    sku: 'TBL-NS-04',
    group: 'tables',
    name: 'Bedside Nightstand',
    description: 'Compact drawer side table',
    kind: 'nightstand',
    width: 0.5,
    depth: 0.42,
    height: 0.54,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    finishCategory: 'wood',
    wallSnap: true,
  },

  {
    id: 'table-coffee-travertine',
    sku: 'TBL-CT-05',
    group: 'tables',
    name: 'Travertine Coffee Table',
    description: 'Honed stone slab on twin drum plinths',
    kind: 'custom_model',
    modelUrl: '/tour/kit/table-coffee-travertine.glb',
    is3DModel: true,
    width: 1.1,
    depth: 0.7,
    height: 0.36,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    finishCategory: 'wood',
    wallSnap: false,
  },
  {
    id: 'table-coffee-round',
    sku: 'TBL-CR-06',
    group: 'tables',
    name: 'Fluted Round Coffee Table',
    description: 'Drum coffee table with a reeded base',
    kind: 'custom_model',
    modelUrl: '/tour/kit/table-coffee-round.glb',
    is3DModel: true,
    width: 0.9,
    depth: 0.9,
    height: 0.38,
    elevation: 0,
    defaultFinishId: 'wood-walnut',
    finishCategory: 'wood',
    wallSnap: false,
  },
  {
    id: 'table-nightstand-drum',
    sku: 'TBL-ND-07',
    group: 'tables',
    name: 'Drum Nightstand',
    description: 'Reeded bedside drum with marble top and lamp',
    kind: 'custom_model',
    modelUrl: '/tour/kit/table-nightstand-drum.glb',
    is3DModel: true,
    width: 0.46,
    depth: 0.46,
    height: 0.52,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    finishCategory: 'wood',
    wallSnap: true,
  },

  // Wardrobes
  {
    id: 'wardrobe-hinged-4d',
    sku: 'WRD-HG-01',
    group: 'wardrobes',
    name: 'Hinged 4-Door Wardrobe',
    description: 'Full-height modular matte white wardrobe',
    kind: 'wardrobe_hinged',
    width: 1.8,
    depth: 0.6,
    height: 2.2,
    elevation: 0,
    defaultFinishId: 'wood-matte-white',
    finishCategory: 'wood',
    wallSnap: true,
  },
  {
    id: 'wardrobe-sliding-mirror',
    sku: 'WRD-SL-02',
    group: 'wardrobes',
    name: 'Sliding Mirror Wardrobe',
    description: 'Space-saving double sliding-door unit',
    kind: 'wardrobe_sliding',
    width: 2.2,
    depth: 0.62,
    height: 2.25,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    finishCategory: 'wood',
    wallSnap: true,
  },
  {
    id: 'wardrobe-corner-l',
    sku: 'WRD-CR-03',
    group: 'wardrobes',
    name: 'Corner L-Wardrobe',
    description: 'Wrap-around corner closet module',
    kind: 'wardrobe_corner',
    width: 1.2,
    depth: 1.2,
    height: 2.2,
    elevation: 0,
    defaultFinishId: 'wood-greige',
    finishCategory: 'wood',
    wallSnap: true,
  },

  // Chairs
  {
    id: 'chair-modern-armchair',
    sku: 'CHR-AM-01',
    group: 'chairs',
    name: 'Modern Armchair (3D)',
    description: 'Walnut frame armchair with sage cushions (.glb)',
    kind: 'custom_model',
    modelUrl: '/models/modern_armchair.glb',
    is3DModel: true,
    width: 0.74,
    depth: 0.68,
    height: 0.84,
    elevation: 0,
    defaultFinishId: 'fabric-olive',
    finishCategory: 'fabric',
    wallSnap: false,
  },
  {
    id: 'chair-accent-olive',
    sku: 'CHR-AC-02',
    group: 'chairs',
    name: 'Accent / Desk Chair',
    description: 'Compact cushioned chair for dining or desk',
    kind: 'chair',
    width: 0.56,
    depth: 0.56,
    height: 0.82,
    elevation: 0,
    defaultFinishId: 'fabric-olive',
    finishCategory: 'fabric',
    wallSnap: false,
  },
  {
    id: 'chair-lounge-rust',
    sku: 'CHR-LN-03',
    group: 'chairs',
    name: 'Terracotta Lounge Chair',
    description: 'Statement occasional seat in rust fabric',
    kind: 'chair',
    width: 0.76,
    depth: 0.74,
    height: 0.78,
    elevation: 0,
    defaultFinishId: 'fabric-rust',
    finishCategory: 'fabric',
    wallSnap: false,
  },

  {
    id: 'chair-midcentury-leather',
    sku: 'CHR-MC-04',
    group: 'chairs',
    name: 'Mid-Century Leather Lounger',
    description: 'Tufted leather recliner on a swivel base',
    kind: 'custom_model',
    modelUrl: '/tour/kit/chair-midcentury-leather.glb',
    is3DModel: true,
    width: 0.8,
    depth: 0.94,
    height: 0.93,
    elevation: 0,
    defaultFinishId: 'fabric-rust',
    finishCategory: 'fabric',
    wallSnap: false,
  },
  {
    id: 'chair-tufted-dining',
    sku: 'CHR-TD-05',
    group: 'chairs',
    name: 'Tufted Dining Chair',
    description: 'Button-tufted dark leather dining chair',
    kind: 'custom_model',
    modelUrl: '/tour/kit/chair-tufted-dining.glb',
    is3DModel: true,
    width: 0.42,
    depth: 0.52,
    height: 0.88,
    elevation: 0,
    defaultFinishId: 'fabric-charcoal',
    finishCategory: 'fabric',
    wallSnap: false,
  },

  // Media & Storage
  {
    id: 'media-tv-55',
    sku: 'MED-TV55-01',
    group: 'media',
    name: 'Smart TV 55"',
    description: 'Slim wall-mounted or console flat-screen TV',
    kind: 'tv',
    width: 1.24,
    depth: 0.08,
    height: 0.72,
    elevation: 1.05,
    defaultFinishId: 'metal-black',
    finishCategory: 'metal',
    wallSnap: true,
  },
  {
    id: 'media-tv-65',
    sku: 'MED-TV65-02',
    group: 'media',
    name: 'Cinema TV 65"',
    description: 'Large living & hall display',
    kind: 'tv',
    width: 1.46,
    depth: 0.08,
    height: 0.84,
    elevation: 1.05,
    defaultFinishId: 'metal-black',
    finishCategory: 'metal',
    wallSnap: true,
  },
  {
    id: 'media-console-walnut',
    sku: 'MED-CN-01',
    group: 'media',
    name: 'Walnut Media Console',
    description: 'Low slatted credenza cabinet',
    kind: 'tv_console',
    width: 1.8,
    depth: 0.42,
    height: 0.52,
    elevation: 0,
    defaultFinishId: 'wood-walnut',
    finishCategory: 'wood',
    wallSnap: true,
  },
  {
    id: 'storage-sideboard-3d',
    sku: 'STR-SB-01',
    group: 'media',
    name: 'Fluted Sideboard (3D)',
    description: 'Oak & marble credenza with brass pulls (.glb)',
    kind: 'custom_model',
    modelUrl: '/models/accent_sideboard.glb',
    is3DModel: true,
    width: 1.6,
    depth: 0.44,
    height: 0.78,
    elevation: 0,
    defaultFinishId: 'wood-oak',
    finishCategory: 'wood',
    wallSnap: true,
  },
  {
    id: 'storage-bookshelf-3d',
    sku: 'STR-BS-02',
    group: 'media',
    name: 'Modern Bookshelf (3D)',
    description: '5-tier walnut shelf stocked with books (.glb)',
    kind: 'custom_model',
    modelUrl: '/models/bookshelf.glb',
    is3DModel: true,
    width: 1.0,
    depth: 0.34,
    height: 1.85,
    elevation: 0,
    defaultFinishId: 'wood-walnut',
    finishCategory: 'wood',
    wallSnap: true,
  },
];

export function detectVariantGroup(item: RoomItem): VariantGroup | null {
  if (item.kind === 'bed') return 'beds';
  if (item.kind === 'sofa') return 'sofas';
  if (item.kind === 'coffee_table' || item.kind === 'desk' || item.kind === 'nightstand') return 'tables';
  if (item.kind.startsWith('wardrobe')) return 'wardrobes';
  if (item.kind === 'chair') return 'chairs';
  if (item.kind === 'tv' || item.kind === 'tv_console') return 'media';
  if (item.kind === 'custom_model') {
    const key = `${item.modelUrl ?? ''} ${item.label}`.toLowerCase();
    if (key.includes('bed')) return 'beds';
    if (key.includes('sofa')) return 'sofas';
    if (key.includes('table') || key.includes('desk')) return 'tables';
    if (key.includes('wardrobe')) return 'wardrobes';
    if (key.includes('chair')) return 'chairs';
    if (key.includes('sideboard') || key.includes('bookshelf') || key.includes('tv') || key.includes('console')) return 'media';
  }
  return null;
}

export function getVariantsForGroup(group: VariantGroup): FurnitureVariant[] {
  return FURNITURE_VARIANTS.filter((v) => v.group === group);
}

export function buildSwapOp(item: RoomItem, variant: FurnitureVariant): RoomOp {
  return {
    type: 'update_item',
    itemId: item.id,
    patch: {
      kind: variant.kind,
      label: variant.name.replace(/\s*\(3D\)$/, ''),
      width: variant.width,
      depth: variant.depth,
      height: variant.height,
      elevation: variant.elevation,
      finishId: variant.defaultFinishId,
      modelUrl: variant.modelUrl,
    },
  };
}
