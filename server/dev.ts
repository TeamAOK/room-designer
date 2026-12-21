import { spawn } from 'node:child_process';

const bridge = spawn('npx', ['tsx', 'server/bridge.ts'], { stdio: 'inherit', shell: true });
const vite = spawn('npx', ['vite'], { stdio: 'inherit', shell: true });

function shutdown() {
  bridge.kill('SIGTERM');
  vite.kill('SIGTERM');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
