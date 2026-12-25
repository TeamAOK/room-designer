/** Writes one RoomScene JSON per preset for scripts/blender/tour/bake_shell.py. Usage: tsx scripts/export-tour-rooms.ts <outDir> */
import fs from 'node:fs';
import path from 'node:path';
import { ROOM_PRESETS } from '../src/scene/presets';

const out = path.resolve(process.argv[2] ?? 'scripts/blender/jobs/tour');
fs.mkdirSync(out, { recursive: true });
for (const p of ROOM_PRESETS) {
  if (p.id === 'blank') continue;
  const slug = p.id === 'living-dining-hall' ? 'grand-hall' : p.id;
  fs.writeFileSync(path.join(out, `${slug}.json`), JSON.stringify({ ...p.build(), slug }));
}
