const BRIDGE_URL = process.env.ROOM_DESIGNER_BRIDGE_URL ?? 'http://127.0.0.1:4177';

async function main() {
  const [cmd = 'status', ...args] = process.argv.slice(2);
  let res: Response;

  switch (cmd) {
    case 'status':
      res = await fetch(`${BRIDGE_URL}/api/health`);
      break;
    case 'room':
      res = await fetch(`${BRIDGE_URL}/api/room`);
      break;
    case 'presets':
      res = await fetch(`${BRIDGE_URL}/api/presets`);
      break;
    case 'load-preset':
      res = await fetch(`${BRIDGE_URL}/api/preset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presetId: args[0] ?? 'bedroom-standard' }),
      });
      break;
    case 'size':
      res = await fetch(`${BRIDGE_URL}/api/op`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          op: { type: 'set_rect_room', width: Number(args[0] ?? 4.2), depth: Number(args[1] ?? 3.6), height: Number(args[2] ?? 2.7) },
          fit: true,
        }),
      });
      break;
    case 'view':
      res = await fetch(`${BRIDGE_URL}/api/view`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewMode: args[0] ?? 'split', fit: true }),
      });
      break;
    case 'preview':
      res = await fetch(`${BRIDGE_URL}/api/preview`, { method: 'POST', body: '{}' });
      break;
    default:
      console.log('Usage: npm run cli -- <status|room|presets|load-preset <id>|size <w> <d> [h]|view <2d|split|3d-orbit|3d-walk>|preview>');
      return;
  }

  const json = await res.json();
  if (cmd === 'preview' && json.dataUrl) {
    console.log(JSON.stringify({ ok: json.ok, savedPath: json.savedPath, base64Length: json.base64Length }, null, 2));
  } else {
    console.log(JSON.stringify(json, null, 2));
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
