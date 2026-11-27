// The AI's handout tool (spread into server/mcp.ts): a letter, note or poster as text, and/or a picture
// file, shown to everyone or to some players (by player or PC name). Pictures are stored like map uploads.
import fs from 'node:fs';
import { z } from 'zod';
import type { GameState } from '../shared/types.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
type Store = (bytes: Buffer, name: string) => { url: string } | string;
const MAX_BYTES = 25 * 1024 * 1024;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function handoutTools({ run, st, storeMap }: { run: Run; st: () => GameState; storeMap?: Store }): Tool[] {
  return [
    {
      name: 'handout',
      description:
        'Show players a handout: it pops up on their screens (a picture fit to a window, a text on parchment) and stays in their Handouts list. ' +
        'Give text (a letter, note, wanted poster; up to 4000 characters) and/or image_path (a PNG/JPEG/WEBP file on this machine, up to 25 MB). ' +
        'to: player or PC names (default everyone). show=false only stores it for the DM to show later. id=<id> shows a prepared or earlier handout (look_at_table lists them) instead of making one. remove=<id> deletes one.',
      shape: {
        title: z.string().optional(),
        text: z.string().optional(),
        image_path: z.string().optional(),
        to: z.array(z.string()).optional().describe('Player or PC names; default everyone'),
        show: z.boolean().optional(),
        id: z.string().optional().describe('Show this existing handout (to: who) instead of making a new one'),
        remove: z.string().optional().describe('A handout id to delete instead'),
      },
      fn: a => {
        if (a.remove) return run('handoutRemove', { id: a.remove });
        const s = st();
        let to: string[] | undefined;
        if (a.to?.length) {
          to = [];
          for (const q of a.to as string[]) {
            const p = Object.values(s.players).find(pl => norm(pl.name) === norm(q) || pl.id === q || (pl.charId && norm(s.characters[pl.charId]?.sheet.name || '') === norm(q)));
            if (!p) return `Refused: no player or claimed PC called "${q}" (players: ${Object.values(s.players).map(pl => pl.name).join(', ') || 'none'})`;
            to.push(p.id);
          }
        }
        if (a.id) return run('handoutShow', { id: a.id, to });
        let image: string | undefined;
        if (a.image_path) {
          if (!storeMap) return 'Refused: picture uploads are not set up on this server';
          const f = String(a.image_path);
          if (!fs.existsSync(f) || !fs.statSync(f).isFile()) return `Refused: no file at ${f}`;
          if (fs.statSync(f).size > MAX_BYTES) return 'Refused: pictures are limited to 25 MB';
          const r = storeMap(fs.readFileSync(f), a.title || 'handout');
          if (typeof r === 'string') return `Refused: ${r}`;
          image = r.url;
        }
        return run('handoutCreate', { title: a.title, text: a.text, image, show: a.show !== false, to });
      },
    },
  ];
}
