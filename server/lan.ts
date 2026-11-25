// This PC's address in the home network: the player link friends on the same Wi-Fi open (the DM's Settings card,
// the startup lines and the Windows app's "Copy player link" all use it).
import os from 'node:os';

type Interfaces = ReturnType<typeof os.networkInterfaces>;

/** Home-network ranges first: 192.168.x, then 10.x, then the rest (172.x is often a virtual switch, WSL or Hyper-V).
 *  Skips loopback and 169.254.x (no network). '' when there is none. */
export function lanAddress(ifaces: Interfaces = os.networkInterfaces()): string {
  const rank = (ip: string) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2);
  const ips = Object.values(ifaces)
    .flat()
    .filter(a => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map(a => a!.address);
  return ips.sort((a, b) => rank(a) - rank(b))[0] || '';
}

/** The player link for the home network, or '' when players there can't reach this table (it listens on
 *  127.0.0.1 only: preparing, or the internet link is set up at start) or the PC has no network. */
export function lanUrl(port: number, localOnly: boolean, ifaces?: Interfaces): string {
  if (localOnly) return '';
  const ip = lanAddress(ifaces);
  return ip ? `http://${ip}:${port}` : '';
}
