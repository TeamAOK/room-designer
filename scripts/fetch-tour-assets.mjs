/** Fetches the CC0 Poly Haven sources used by the tour furniture kit and room shells (git-ignored, reproducible). */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve('scripts/blender/assets');
const UA = { headers: { 'User-Agent': 'Mozilla/5.0' } };
const TEX = {
  curly_teddy_natural: '1k', rough_linen: '1k', poly_wool_herringbone: '1k', brown_leather: '1k', oak_veneer_01: '1k',
  american_walnut_veneer: '1k', white_stucco: '1k', herringbone_parquet: '2k', smooth_concrete_floor: '2k', rectangular_parquet: '2k',
};
const MODELS = ['modern_arm_chair_01', 'mid_century_lounge_chair', 'dining_chair_02', 'potted_plant_01', 'potted_plant_02', 'potted_plant_04', 'modern_ceiling_lamp_01', 'ceramic_vase_01', 'ceramic_vase_03'];
const HDRIS = ['qwantani_morning', 'qwantani_sunset', 'qwantani_night', 'qwantani_noon'];

const files = (id) => fetch(`https://api.polyhaven.com/files/${id}`, UA).then((r) => r.json());
async function get(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const r = await fetch(url, UA);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
}
const jobs = [
  ...Object.entries(TEX).map(async ([id, res]) => {
    const f = await files(id);
    const maps = { diff: f.Diffuse ?? f.diffuse, nor: f.nor_gl, rough: f.Rough };
    await Promise.all(Object.entries(maps).filter(([, m]) => m).map(([k, m]) => get(m[res].jpg.url, path.join(ROOT, 'tour_tex', id, `${k}.jpg`))));
  }),
  ...MODELS.map(async (id) => {
    const g = (await files(id)).gltf['1k'].gltf;
    const dir = path.join(ROOT, 'models', id);
    await Promise.all([get(g.url, path.join(dir, `${id}.gltf`)), ...Object.entries(g.include).map(([p, i]) => {
      const dest = path.resolve(dir, p);
      if (!dest.startsWith(dir + path.sep)) throw new Error(`unsafe path ${p}`);
      return get(i.url, dest);
    })]);
  }),
  ...HDRIS.map(async (id) => get((await files(id)).hdri['4k'].hdr.url, path.join(ROOT, 'hdri', `${id}.hdr`))),
];
const res = await Promise.allSettled(jobs);
const bad = res.filter((r) => r.status === 'rejected');
bad.forEach((b) => console.error(String(b.reason)));
console.log(`ok ${res.length - bad.length}/${res.length}`);
process.exit(bad.length ? 1 : 0);
