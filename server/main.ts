// Verge server from the command line (the server itself is server/app.ts).
// `node server/main.ts [--dev] [--tunnel] [--port N] [--config file] [--saves dir] [--fresh] [--campaign id]
//   [--custom-campaigns dir]`
// --config/--saves/--fresh let tests and tools run a throwaway table (--fresh starts from the campaign seed).
import path from 'node:path';
import { startServer } from './app.ts';

const argv = process.argv.slice(2);
const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);

const verge = await startServer({
  dev: argv.includes('--dev'),
  configFile: arg('--config') && path.resolve(arg('--config')!),
  savesDir: arg('--saves') && path.resolve(arg('--saves')!),
  customCampaignsDir: arg('--custom-campaigns') && path.resolve(arg('--custom-campaigns')!), // default campaigns-custom/
  port: arg('--port') ? Number(arg('--port')) : undefined,
  campaign: arg('--campaign'),
  tunnel: argv.includes('--tunnel'),
  fresh: argv.includes('--fresh'),
});

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    setTimeout(() => process.exit(0), 2000).unref(); // the save is written first thing; don't wait long for sockets
    verge.stop().finally(() => process.exit(0));
  });
