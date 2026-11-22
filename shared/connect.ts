// Text for the DM's "Connect your AI" page: how to hook Claude Code, the Claude app or Codex up to
// Verge's MCP endpoint, and the prompt that makes it a good DM. `url` is the MCP endpoint
// (e.g. https://xyz.trycloudflare.com/mcp), `token` the bearer token from verge.config.json.

export type AiRole = 'full' | 'codm' | 'npcs';

export interface ConnectStep {
  title: string;
  text: string;
  copy?: string; // the exact command / config for the clipboard
}

export function connectSteps(url: string, token: string): ConnectStep[] {
  const local = /^https?:\/\/(localhost|127\.|\[::1\])/.test(url);
  return [
    {
      title: 'Claude Code',
      text: 'Run this once in a terminal, then start Claude Code and paste the prompt below. Check with /mcp that "verge" is connected.',
      copy: `claude mcp add --transport http verge ${url} --header "Authorization: Bearer ${token}"`,
    },
    {
      title: 'Claude app (custom connector)',
      text:
        'Settings > Connectors > Add custom connector. Name it Verge and paste this URL (the token is part of it, so keep it private). ' +
        'Then start a chat, enable the Verge connector and paste the prompt below.' +
        (local ? ' The app connects from the internet: start Verge with --tunnel and use the internet link, localhost will not work.' : ''),
      copy: `${url.replace(/\/$/, '')}/${encodeURIComponent(token)}`,
    },
    {
      title: 'Codex',
      text:
        'Add this to ~/.codex/config.toml (or .codex/config.toml in a trusted project), restart Codex, check with `codex mcp list`, then paste the prompt below. ' +
        'To keep the token out of the file use bearer_token_env_var = "VERGE_MCP_TOKEN" instead of http_headers.',
      copy: `[mcp_servers.verge]\nurl = "${url}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }`,
    },
    {
      title: 'Fast settings',
      text:
        'Players should rarely wait on the AI. Use a fast setup for live play: Claude Code fast mode or a small model (Haiku / Sonnet) with extended thinking off; ' +
        'Codex with low reasoning effort. Switch to a strong model for prep between sessions.',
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
