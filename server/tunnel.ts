// Cloudflare quick tunnel (ported from MithosPlayerBridge/bridge.mjs): gives players an https link.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './auth.ts';
import { ROOT } from './store.ts';

function findCloudflared(cfg: Config) {
  const candidates = [
    cfg.cloudflared,
    path.join(ROOT, 'cloudflared.exe'),
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
  ].filter(Boolean);
  return candidates.find(c => fs.existsSync(c)) || 'cloudflared'; // hope it's on PATH
}

export type Tunnel = ReturnType<typeof startTunnel>;

/** Starts the tunnel and calls onUrl with the public link (again after a restart: the link changes).
 *  onMissing: cloudflared isn't installed. stop() ends it for good. */
export function startTunnel(cfg: Config, local: string, onUrl: (url: string) => void, onMissing?: () => void) {
  let proc: ChildProcess | null = null;
  let retry: NodeJS.Timeout | undefined;
  const start = () => {
    const p = spawn(findCloudflared(cfg), ['tunnel', '--no-autoupdate', '--url', local], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    proc = p;
    let announced = false;
    const scan = (chunk: Buffer) => {
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(String(chunk));
      if (m && !announced) {
        announced = true;
        onUrl(m[0]);
      }
    };
    p.stdout?.on('data', scan);
    p.stderr?.on('data', scan);
    p.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        console.log('cloudflared was not found. Install it once with:\n    winget install --id Cloudflare.cloudflared');
        onMissing?.();
      } else console.log(`tunnel error: ${err.message}`);
    });
    p.on('exit', code => {
      if (proc !== p) return;
      console.log(`tunnel stopped (code ${code}); restarting in 5 s. The public link will change.`);
      retry = setTimeout(start, 5000);
    });
  };
  const kill = () => proc?.kill();
  start();
  process.on('exit', kill);
  return {
    stop() {
      clearTimeout(retry);
      const p = proc;
      proc = null; // no restart
      p?.kill();
      process.off('exit', kill);
    },
  };
}
