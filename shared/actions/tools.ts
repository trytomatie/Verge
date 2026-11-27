// Action schemas for shops, loot and items (server/shop.ts), the stream's table actions (server/stream.ts:
// streamLog, cheer), what characters remember (server/memory.ts), the AI's notes and rulings
// (server/dmtools.ts) and the job board (server/jobs.ts).
import { z } from 'zod';
import { act, arr, bool, id, ID, LONG, NAME, num, str, TEXT } from './base.ts';

/** An inventory line: its index or (part of) its name. */
const item = () => z.union([str(NAME), num()]);
/** A stock row: "Potion of healing x3", or {item, qty (-1 = endless), price in gp}. */
const stockRow = z.union([str(NAME), z.object({ item: str(NAME), qty: num().nullish(), price: z.union([num(), z.literal('')]).nullish() })]);
/** The shop fields shopCreate and shopUpdate share (server/shop.ts shopPatch, addMagic). */
const shopFields = {
  keeper: str(NAME).optional(),
  stock: arr(stockRow, 500).optional(),
  mult: num().optional(),
  buyPct: num().optional(),
  for: arr(id(), 100).optional(),
  addMagic: z.object({ rarity: str(ID).optional(), n: num().optional() }).nullish(),
};
const SLOT = z.enum(['head', 'cloak', 'body', 'hands', 'feet', 'amulet', 'ring1', 'ring2', 'main', 'off', 'ranged']);
/** One id or a list of them (memory facts' `about`). */
const ids = () => z.union([id(), arr(id(), 50)]);
/** Memory facts' tags (server/memory.ts cleanTags shortens and limits them): a list or "a, b". */
const tags = () => z.union([str(NAME), arr(str(NAME), 20)]);

export const toolsActions = [
  // shops and trade
  act('shopCreate', { name: str(NAME).optional(), open: bool().optional(), ...shopFields }),
  act('shopUpdate', { shop: id(), name: str(NAME).optional(), ...shopFields }),
  act('shopOpen', { shop: id(), for: arr(id(), 100).optional() }),
  act('shopClose', { shop: id() }),
  act('shopRemove', { shop: id() }),
  act('buy', { shop: id(), char: id(), item: item(), qty: num().optional() }),
  act('sell', { shop: id(), char: id(), item: item(), qty: num().optional() }),
  // items and gold between characters and loot piles
  act('giveItem', { to: id(), item: item(), qty: num().optional(), from: id().optional() }),
  act('takeItem', { from: id(), item: item(), qty: num().optional(), to: id().optional() }),
  act('giveGold', { to: id(), amount: num(), from: id().optional() }),
  act('takeGold', { from: id(), amount: z.union([num(), z.literal('all')]).optional(), to: id().optional() }),
  act('splitGold', { amount: num().optional(), from: id().optional(), chars: arr(id(), 50).optional() }),
  act('lootPile', { x: num(), y: num(), name: str(NAME).optional(), items: arr(str(NAME), 200).optional(), gold: num().optional(), hidden: bool().optional() }),
  act('dropItem', { char: id(), item: item(), qty: num().optional(), pile: id().optional() }),
  act('grantItem', { char: id(), item: str(NAME), qty: num().optional(), equip: bool().optional(), attune: bool().optional(), charges: num().optional() }),
  act('ungrantItem', { char: id(), item: item(), qty: num().optional() }),
  act('attune', { char: id(), item: item(), on: bool().optional() }),
  act('equip', { char: id(), item: item(), slot: SLOT.optional() }),
  act('unequip', { char: id(), slot: SLOT }),

  // the stream (DM side; the key must be a log.stream* line, checked by the handler)
  act('streamLog', { key: str(ID), params: z.record(str(ID), z.union([str(TEXT), num()])).optional(), secret: bool().optional() }),
  act('cheer', { char: id() }),

  // memory (handlers trim texts to their own limits)
  act('memoryRemember', { char: id(), text: str().optional(), about: ids().nullish(), pin: bool().optional(), summary: str().optional(), tags: tags().optional() }),
  act('memoryFeel', { char: id(), toward: id(), delta: num().optional(), score: num().optional(), label: str(NAME).optional(), clear: bool().optional(), stage: str(ID).optional(), moment: str().optional() }),
  act('memoryMoment', { char: id(), toward: id(), text: str() }),
  act('memoryStageCheck', { char: id(), toward: id(), skill: str(ID).optional() }),
  act('memoryTraits', { char: id(), romance: str(ID).optional(), likes: str().optional(), dislikes: str().optional(), boundaries: str().optional() }),
  act('memoryForget', { char: id(), fact: str(ID) }),
  act('memoryEdit', { char: id(), fact: str(ID), text: str().optional(), pin: bool().optional(), about: ids().nullish(), tags: tags().optional() }),
  act('memorySummary', { char: id(), summary: str().optional(), earlier: str().optional() }),

  // the AI's topic notes and rulings
  act('topicNote', { topic: str(NAME), text: str(LONG).optional() }),
  act('topicEdit', { id: id(), title: str(NAME).optional(), text: str(LONG).optional(), closed: bool().optional() }),
  act('topicRemove', { id: id() }),
  act('ruling', { text: str() }),
  act('rulingRemove', { id: id() }),

  // jobs
  // priority: a word passes so the handler's own "Priority is a number" answer reaches the AI (tests/jobs.test.ts)
  act('jobAdd', { kind: str(ID), brief: str(), priority: z.union([num(), str(ID)]).nullish() }),
  act('jobClaim', { id: id().nullish(), worker: str(NAME) }),
  act('jobDone', { id: id(), text: str(LONG), refs: arr(z.object({ type: str(ID), id: str(NAME) }), 50).nullish() }),
  act('jobFail', { id: id(), reason: str(LONG) }),
  act('jobCancel', { id: id() }),
  act('jobRetry', { id: id() }),
] as const;
