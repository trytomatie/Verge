// The soundboard's sounds (server action `sfx`, MCP tool `sfx`); the client synthesizes each one (client/src/sfx.ts).
export const SFX = ['door', 'thunder', 'clash', 'coin', 'chime', 'growl', 'bell'] as const;
export type SfxName = (typeof SFX)[number];
