/**
 * Downloads verified CC0 1k furniture models & PBR textures from Poly Haven's public API
 * into scripts/blender/assets/ for AAA photorealistic Cycles baking & glTF export.
 */
import fs from 'node:fs';
import path from 'node:path';

const ASSETS_DIR = path.resolve(process.cwd(), 'scripts', 'blender', 'assets');
const MODELS_DIR = path.join(ASSETS_DIR, 'models');
const TEX_DIR = path.join(ASSETS_DIR, 'textures');
fs.mkdirSync(MODELS_DIR, { recursive: true });
fs.mkdirSync(TEX_DIR, { recursive: true });

const MODELS = [
  'sofa_03',
  'mid_century_lounge_chair',
  'modern_coffee_table_02',
  'dining_table',
  'dining_chair_02',
  'modern_wooden_cabinet',
  'calathea_orbifolia_01',
  'potted_plant_02',
  'modern_ceiling_lamp_01',
];

const TEXTURES = [
  'herringbone_parquet',
  'painted_plaster_wall',
  'american_walnut_veneer',
];

async function downloadFile(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed ${res.status} ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
}

async function fetchModel(id) {
  const dir = path.join(MODELS_DIR, id);
  const gltfPath = path.join(dir, `${id}.gltf`);
  if (fs.existsSync(gltfPath)) {
    console.log(`[skip] model ${id}`);
    return;
  }
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  const entry = files?.gltf?.['1k']?.gltf ?? files?.gltf?.['2k']?.gltf;
  if (!entry) {
    console.warn(`[warn] no gltf for ${id}`);
    return;
  }
  await downloadFile(entry.url, gltfPath);
  const includes = entry.include ?? {};
  for (const [relPath, info] of Object.entries(includes)) {
    await downloadFile(info.url, path.join(dir, relPath));
  }
  console.log(`[ok] model ${id} (${Object.keys(includes).length + 1} files)`);
}

async function fetchTexture(id) {
  const dir = path.join(TEX_DIR, id);
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  const pickMap = (keys) => {
    for (const k of keys) {
      const m = files?.[k]?.['1k']?.jpg ?? files?.[k]?.['1k']?.png;
      if (m) return m;
    }
    return null;
  };
  const diff = pickMap(['Diffuse', 'diff', 'col']);
  const rough = pickMap(['Rough', 'rough']);
  const nor = pickMap(['nor_gl', 'Normal']);
  if (diff) await downloadFile(diff.url, path.join(dir, 'diffuse.jpg'));
  if (rough) await downloadFile(rough.url, path.join(dir, 'roughness.jpg'));
  if (nor) await downloadFile(nor.url, path.join(dir, 'normal.jpg'));
  console.log(`[ok] texture ${id}`);
}

async function main() {
  for (const id of MODELS) {
    try {
      await fetchModel(id);
    } catch (err) {
      console.warn(`[err] model ${id}: ${err.message}`);
    }
  }
  for (const id of TEXTURES) {
    try {
      await fetchTexture(id);
    } catch (err) {
      console.warn(`[err] texture ${id}: ${err.message}`);
    }
  }
  console.log('Done fetching Poly Haven CC0 assets!');
}

main();
