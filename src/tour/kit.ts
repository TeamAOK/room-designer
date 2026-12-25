import type { RoomItem } from '../scene/schema';
import { FURNITURE_VARIANTS } from '../scene/variants';

/** Maps any room item to the modelled furniture-kit piece that represents it. */
export function kitIdFor(item: RoomItem): string | null {
  const exact = FURNITURE_VARIANTS.find(
    (v) =>
      v.kind === item.kind &&
      (v.modelUrl ?? '') === (item.modelUrl ?? '') &&
      Math.abs(v.width - item.width) < 0.005 &&
      Math.abs(v.depth - item.depth) < 0.005 &&
      v.name.replace(/\s*\(3D\)$/, '') === item.label
  );
  if (exact) return exact.id;

  switch (item.kind) {
    case 'bed':
      if (item.width < 1.3) return 'bed-single-compact';
      if (item.finishId === 'fabric-charcoal') return 'bed-platform-charcoal';
      return item.width > 1.85 ? 'bed-king-suite' : 'bed-queen-linen';
    case 'sofa':
      if (item.width < 1.85) return 'sofa-loveseat-2seat';
      return item.finishId === 'fabric-cream' ? 'sofa-boucle-lounge' : 'sofa-slate-3seat';
    case 'coffee_table': return 'table-coffee-walnut';
    case 'desk': return 'table-study-desk';
    case 'nightstand': return 'table-nightstand';
    case 'wardrobe_hinged': return 'wardrobe-hinged-4d';
    case 'wardrobe_sliding': return 'wardrobe-sliding-mirror';
    case 'wardrobe_corner': return 'wardrobe-corner-l';
    case 'chair': return item.width >= 0.64 ? 'chair-lounge-rust' : 'chair-accent-olive';
    case 'tv': return item.width > 1.35 ? 'media-tv-65' : 'media-tv-55';
    case 'tv_console': return 'media-console-walnut';
    case 'rug': return 'decor-rug';
    case 'custom_model': {
      const url = (item.modelUrl ?? '').toLowerCase();
      const own = url.match(/\/tour\/kit\/([a-z0-9-]+)\.glb$/);
      if (own) return own[1];
      if (url.includes('modern_armchair')) return 'chair-modern-armchair';
      if (url.includes('dining_table')) return 'table-dining-oak';
      if (url.includes('accent_sideboard')) return 'storage-sideboard-3d';
      if (url.includes('bookshelf')) return 'storage-bookshelf-3d';
      if (url.includes('floor_lamp')) return 'decor-floor-lamp';
      if (url.includes('potted_plant')) return 'decor-plant';
      if (url.includes('pendant_lamp')) return 'decor-pendant';
      return null;
    }
    default:
      return null;
  }
}

export const slugForPreset = (id: string) => (id === 'living-dining-hall' ? 'grand-hall' : id);
export const slugForScene = (id: string) => slugForPreset(id.replace(/^room-/, ''));
