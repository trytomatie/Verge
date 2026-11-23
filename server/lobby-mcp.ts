// The AI's lobby and campaign tools (spread into server/mcp.ts): approve_player / deny_player (only when the
// DM allowed it: settings.aiApproves), list_campaigns / switch_campaign / create_campaign.
import { z } from 'zod';
import type { GameState } from '../shared/types.ts';
import type { CampaignInfo } from './campaigns.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
/** What main.ts lends the MCP for campaigns. */
export interface CampaignApi {
  list(): CampaignInfo[];
  active(): string;
  create(name: string, template?: string): { id: string } | string;
  switchTo(id: string): { id: string } | string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function lobbyTools({ run, st, campaigns }: { run: Run; st: () => GameState; campaigns?: CampaignApi }): Tool[] {
  /** A player by id or name (waiting ones first). */
  const findPlayer = (q: string) => {
    const all = Object.values(st().players).sort((a, b) => Number(!!b.lobby) - Number(!!a.lobby));
    return all.find(p => p.id === q) || all.find(p => norm(p.name) === norm(q)) || all.find(p => norm(p.name).startsWith(norm(q)));
  };
  const decide = (type: 'approve' | 'deny') => (a: { player: string; always?: boolean }) => {
    const p = findPlayer(String(a.player || ''));
    if (!p) return `No player "${a.player}" (waiting: ${Object.values(st().players).filter(x => x.lobby === 'waiting').map(x => x.name).join(', ') || 'nobody'})`;
    return run(type, { player: p.id, always: a.always });
  };
  const fmt = (c: CampaignInfo, active: string) => `- ${c.name} (${c.id})${c.id === active ? ' ACTIVE' : ''}${c.builtIn ? ' built-in' : c.seed ? ' custom' : ' custom (save only)'}`;

  const tools: Tool[] = [
    {
      name: 'approve_player',
      description: 'Let a player waiting in the lobby join the table (look_at_table lists "join" queue items). Only works when the DM allowed the AI to approve (Settings). always=true lets this name in without asking next time.',
      shape: { player: z.string().describe('Player name or id'), always: z.boolean().optional() },
      fn: decide('approve'),
    },
    {
      name: 'deny_player',
      description: 'Turn away a player waiting in the lobby (they may ask again by logging in). Only when the DM allowed the AI to approve.',
      shape: { player: z.string().describe('Player name or id') },
      fn: decide('deny'),
    },
  ];
  if (!campaigns) return tools;
  return [
    ...tools,
    {
      name: 'list_campaigns',
      description: 'The campaigns on this server, which one is open, and whether each is built-in (ships with Verge) or custom (made or added by the DM).',
      shape: {},
      fn: () => {
        const active = campaigns.active();
        return campaigns.list().map(c => fmt(c, active)).join('\n') || 'No campaigns';
      },
    },
    {
      name: 'switch_campaign',
      description: 'Save the open campaign and open another (players at the table follow; the lobby is per campaign). Not during a fight.',
      shape: { campaign: z.string().describe('Campaign id or name') },
      fn: a => {
        if (st().combat) return 'Refused: end the fight first';
        const list = campaigns.list();
        const c = list.find(x => x.id === a.campaign) || list.find(x => norm(x.name) === norm(String(a.campaign))) || list.find(x => norm(x.name).startsWith(norm(String(a.campaign))));
        if (!c) return `No campaign "${a.campaign}" (have: ${list.map(x => x.name).join(', ')})`;
        const r = campaigns.switchTo(c.id);
        return typeof r === 'string' ? `Refused: ${r}` : `Switched to ${c.name} (${c.id}). Call look_at_table.`;
      },
    },
    {
      name: 'create_campaign',
      description: 'Create a new campaign: empty (one blank scene), or a fresh copy of a template campaign (its scenes, characters and NPC library). Does not switch to it.',
      shape: { name: z.string(), template: z.string().optional().describe('Campaign id to copy from (list_campaigns)') },
      fn: a => {
        const r = campaigns.create(a.name, a.template || undefined);
        return typeof r === 'string' ? `Refused: ${r}` : `Created ${a.name} (${r.id}); switch_campaign to open it`;
      },
    },
  ];
}
