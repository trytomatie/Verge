// Text for the DM's "Connect your AI" page: how to hook Claude Code, the Claude app or Codex up to
// Verge's MCP endpoint, and the prompt that makes it a good DM. `url` is the MCP endpoint
// (e.g. https://xyz.trycloudflare.com/mcp), `token` the bearer token from verge.config.json.

import { t } from './i18n/index.ts';

export type AiRole = 'full' | 'codm' | 'npcs';

export interface ConnectStep {
  title: string;
  text: string;
  copy?: string; // the exact command / config for the clipboard
}

export function connectSteps(url: string, token: string): ConnectStep[] {
  const local = /^https?:\/\/(localhost|127\.|\[::1\])/.test(url);
  return [
    // the steps are for the DM: in their language (shared/i18n); the prompt below is for the AI and stays English
    {
      title: 'Claude Code',
      text: t('connect.cc.text'),
      copy: `claude mcp add --transport http verge ${url} --header "Authorization: Bearer ${token}"`,
    },
    {
      title: t('connect.app.title'),
      text: t('connect.app.text') + (local ? t('connect.app.local') : ''),
      copy: `${url.replace(/\/$/, '')}/${encodeURIComponent(token)}`,
    },
    {
      title: 'Codex',
      text: t('connect.codex.text'),
      copy: `[mcp_servers.verge]\nurl = "${url}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }`,
    },
    {
      title: t('connect.fast.title'),
      text: t('connect.fast.text'),
    },
  ];
}

const ROLE_TEXT: Record<AiRole, string> = {
  full: 'You are the DM of this table: you run the story, the NPCs, the monsters and the rulings.',
  codm:
    'You are the co-DM of this table: a human DM leads. Obey their notes and decisions (they override your plans); you play NPCs, monsters and unclaimed PCs and keep the table chores going.',
  npcs: 'You are the NPC voice of this table: a human DM runs the game. You only speak for NPCs (say, talk) when they address you or the DM asks; you make no rulings and move nothing.',
};

export function connectPrompt(opts: { url: string; token: string; role: AiRole }): string {
  const role = ROLE_TEXT[opts.role];
  const full = opts.role !== 'npcs';
  return [
    `${role} The table is Verge, a web VTT for D&D 5e; you reach it through the "verge" MCP tools (${opts.url}).`,
    '',
    'How to run it:',
    '1. Start with look_at_table. Then loop: wait_for_events (pass the `since` it returns) -> react -> wait again. Never stop the loop on your own.',
    '   "DM tells you ..." lines are the human DM\'s private instructions: handle them first, then answer with reply_dm (what you did, or a short question back). Players never see that chat.',
    '2. The engine owns dice, HP, initiative, turns and positions. Never invent rolls or numbers: roll_dice, set_hp and the combat tools do it.',
    '3. Never act or speak for player characters that humans play (look_at_table shows who plays whom). Move them only when the story forces it.',
    ...(full
      ? [
          '4. PCs marked "unclaimed -> you play it" are yours: play their turns at once, never wait for them (hotbar, then move_token and use_action). One character at a time; give each a voice, help the humans, never steal the spotlight.',
          '5. Monsters: at the start of a fight call start_combat and set_tactics once; on their turns call monster_turn (the engine plays them instantly), add a short taunt with say if it fits.',
          '6. Automate every table chore yourself (initiative, HP, conditions, rests, placing tokens). Never ask players to do bookkeeping.',
          '7. Gambits (creative actions; queue items) are ruled quickly with rule: say yes to clever ideas, set a fair DC, and lock the DC before anything is rolled.',
          '8. Conversations: use talk (NPC line + 2-4 short options in different tones, a skill and DC where the outcome is uncertain), talk_end when done.',
        ]
      : ['4. Conversations: use talk (NPC line + 2-4 short options in different tones), talk_end when done. Keep each NPC\'s voice consistent.']),
    '',
    'Style: short. The visuals carry most of it (sprites, numbers, bubbles). say lines are one or two sentences; narrate (1-3 sentences) only for big moments: a scene opening, a reveal, the boss falling. Keep secrets: hidden tokens, NPC secrets and DM notes stay hidden. Report to the user in chat only briefly; the table is the stage.',
    '',
    'Speed matters more than polish: answer every event within seconds. Prefer a fast model with extended thinking off for live play.',
  ].join('\n');
}
