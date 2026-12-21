import type { ItemKind } from './schema';

export interface ModelAsset {
  id: string;
  name: string;
  category: 'seating' | 'tables' | 'storage' | 'lighting' | 'decor' | 'imported';
  description: string;
  url: string;
  width: number;
  depth: number;
  height: number;
  elevation: number;
  wallSnap: boolean;
  source: 'bundled' | 'upload' | 'external';
  kind: ItemKind;
  defaultFinishId: string;
}

/**
 * Bundled real glTF 2.0 (.glb) 3D models in public/models/.
 * Plug future remote furniture APIs/catalogs into `searchModelSources()`.
 */
export const BUNDLED_3D_MODELS: ModelAsset[] = [
  {
    id: 'glb-modern-armchair',
    name: 'Modern Armchair (3D)',
    category: 'seating',
    description: 'Mid-century walnut armchair with sage cushions',
    url: '/models/modern_armchair.glb',
    width: 0.74,
    depth: 0.68,
    height: 0.84,
    elevation: 0,
    wallSnap: false,
    source: 'bundled',
    kind: 'custom_model',
    defaultFinishId: 'fabric-olive',
  },
  {
    id: 'glb-dining-table',
    name: 'Oak Dining Table (3D)',
    category: 'tables',
    description: 'Tapered-leg solid oak 6-seat dining table',
    url: '/models/dining_table.glb',
    width: 1.9,
    depth: 0.96,
    height: 0.76,
    elevation: 0,
    wallSnap: false,
    source: 'bundled',
    kind: 'custom_model',
    defaultFinishId: 'wood-oak',
  },
  {
    id: 'glb-bookshelf',
    name: 'Modern Bookshelf (3D)',
    category: 'storage',
    description: 'Walnut 5-tier open shelf stocked with books',
    url: '/models/bookshelf.glb',
    width: 1.0,
    depth: 0.34,
    height: 1.85,
    elevation: 0,
    wallSnap: true,
    source: 'bundled',
    kind: 'custom_model',
    defaultFinishId: 'wood-walnut',
  },
  {
    id: 'glb-accent-sideboard',
    name: 'Fluted Sideboard (3D)',
    category: 'storage',
    description: 'Oak & marble credenza with brass pulls',
    url: '/models/accent_sideboard.glb',
    width: 1.6,
    depth: 0.44,
    height: 0.78,
    elevation: 0,
    wallSnap: true,
    source: 'bundled',
    kind: 'custom_model',
    defaultFinishId: 'wood-oak',
  },
  {
    id: 'glb-potted-plant',
    name: 'Potted Plant (3D)',
    category: 'decor',
    description: 'Terracotta pot with lush multi-cluster foliage',
    url: '/models/potted_plant.glb',
    width: 0.56,
    depth: 0.56,
    height: 1.24,
    elevation: 0,
    wallSnap: false,
    source: 'bundled',
    kind: 'custom_model',
    defaultFinishId: 'fabric-olive',
  },
  {
    id: 'glb-floor-lamp',
    name: 'Brass Floor Lamp (3D)',
    category: 'lighting',
    description: 'Marble-base brass floor lamp with drum shade',
    url: '/models/floor_lamp.glb',
    width: 0.42,
    depth: 0.42,
    height: 1.62,
    elevation: 0,
    wallSnap: false,
    source: 'bundled',
    kind: 'custom_model',
    defaultFinishId: 'wood-matte-white',
  },
  {
    id: 'glb-pendant-lamp',
    name: 'Pendant Dome Lamp (3D)',
    category: 'lighting',
    description: 'Suspended brass dome pendant fixture',
    url: '/models/pendant_lamp.glb',
    width: 0.52,
    depth: 0.52,
    height: 0.7,
    elevation: 2.0,
    wallSnap: false,
    source: 'bundled',
    kind: 'custom_model',
    defaultFinishId: 'metal-black',
  },
];

/**
 * Pluggable adapter interface for connecting external furniture sources later.
 */
export interface FurnitureModelProvider {
  id: string;
  label: string;
  search: (query: string) => Promise<ModelAsset[]>;
}

const builtinProvider: FurnitureModelProvider = {
  id: 'bundled',
  label: 'Built-in 3D Library',
  async search(query: string) {
    const q = query.trim().toLowerCase();
    if (!q) return BUNDLED_3D_MODELS;
    return BUNDLED_3D_MODELS.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
    );
  },
};

export async function searchModelSources(query = '', customAssets: ModelAsset[] = []): Promise<ModelAsset[]> {
  const builtin = await builtinProvider.search(query);
  const q = query.trim().toLowerCase();
  const filteredCustom = customAssets.filter(
    (m) => !q || m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q)
  );
  return [...filteredCustom, ...builtin];
}
