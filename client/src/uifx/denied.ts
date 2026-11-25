// The "denied" signal: the player tried something that can't be done now (a refusal from the server, a click
// on a greyed slot). The action bar listens (uifx/fx.tsx useDeniedShake). No imports, so ui.tsx can use it.

export const DENIED = 'verge-denied';

export const denied = () => void dispatchEvent(new Event(DENIED));
