import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createSceneFromPreset, ROOM_PRESETS } from '../src/scene/presets';

const REPO_ROOT = process.cwd();
const JOBS_DIR = path.join(REPO_ROOT, 'scripts', 'blender', 'jobs');
const RAW_DIR = path.join(REPO_ROOT, 'scripts', 'blender', 'raw_bakes');
const OUT_ROOT = path.join(REPO_ROOT, 'public', 'immersive');
const BLENDER_BIN = process.env.BLENDER_BIN ?? '/usr/bin/blender';
const PY_BIN =
  process.env.BAKE_PYTHON ??
  '/home/sahilarora/.gemini/antigravity/plugin_data/cad/venv/bin/python';
const BAKER = path.join(REPO_ROOT, 'scripts', 'blender', 'bake_room_scene.py');
const ENCODER = path.join(REPO_ROOT, 'scripts', 'encode-lightmaps.py');

fs.mkdirSync(JOBS_DIR, { recursive: true });
fs.mkdirSync(RAW_DIR, { recursive: true });
fs.mkdirSync(OUT_ROOT, { recursive: true });

function slugForPreset(id: string): string {
  return id === 'living-dining-hall' ? 'grand-hall' : id.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
}

const onlyArgIdx = process.argv.indexOf('--only');
const onlySlugs =
  onlyArgIdx >= 0 && process.argv[onlyArgIdx + 1]
    ? new Set(process.argv[onlyArgIdx + 1].split(',').map((s) => s.trim()))
    : null;
const targets = ROOM_PRESETS.filter((p) => {
  if (p.id === 'blank') return false;
  if (!onlySlugs) return true;
  return onlySlugs.has(slugForPreset(p.id));
});
const forceAll = process.argv.includes('--force') || Boolean(onlySlugs);

console.log(`[bake-all] Checking ${targets.length} room presets...`);

let doneCount = 0;
let skippedCount = 0;
const failures: string[] = [];

for (let i = 0; i < targets.length; i++) {
  const preset = targets[i];
  const slug = slugForPreset(preset.id);
  const manifestPath = path.join(OUT_ROOT, slug, 'scene.json');

  if (!forceAll && fs.existsSync(manifestPath)) {
    console.log(`[bake-all] (${i + 1}/${targets.length}) SKIP ${slug} (already baked)`);
    skippedCount++;
    continue;
  }

  const scene = createSceneFromPreset(preset.id);
  const inputPath = path.join(JOBS_DIR, `${slug}.json`);
  const rawDir = path.join(RAW_DIR, slug);
  const outDir = path.join(OUT_ROOT, slug);
  fs.mkdirSync(rawDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(inputPath, JSON.stringify(scene, null, 2), 'utf8');

  const t0 = Date.now();
  console.log(`[bake-all] (${i + 1}/${targets.length}) BAKING ${slug} ("${scene.name}")...`);
  try {
    execFileSync(
      BLENDER_BIN,
      [
        '--background',
        '--python',
        BAKER,
        '--',
        '--input',
        inputPath,
        '--raw-dir',
        rawDir,
        '--out-dir',
        outDir,
        '--size',
        '1024',
        '--samples',
        '14',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    execFileSync(
      PY_BIN,
      [ENCODER, '--raw-dir', rawDir, '--out-dir', outDir, '--slug', slug],
      { env: { ...process.env, PYTHONSAFEPATH: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`[bake-all] DONE ${slug} in ${sec}s`);
    doneCount++;
  } catch (err) {
    console.error(`[bake-all] FAILED ${slug}:`, err instanceof Error ? err.message : String(err));
    failures.push(slug);
  }
}

console.log(`[bake-all] FINISHED: baked=${doneCount}, skipped=${skippedCount}, failed=${failures.length}`);
if (failures.length > 0) {
  console.error(`[bake-all] Failed rooms: ${failures.join(', ')}`);
  process.exit(1);
}
