// Action schemas for the world and table-side handlers: server/scenes.ts, drawings.ts, handouts.ts, rewards.ts,
// journal.ts, library.ts, areas.ts, light.ts, time.ts, sceneready.ts, audio.ts, lobby.ts, chat.ts, ask.ts.
// Handlers still check values (in the grid, known names, counts); these check types and sizes. String caps sit
// above the handlers' own slices, so nothing that used to be shortened is refused now.
import { z } from 'zod';
import { act, arr, bool, id, json, jsonObj, LONG, NAME, num, sq, str, TEXT, URL } from './base.ts';

const CELLS = 1_000_000; // a fine scene is up to 1000x1000 cells
const ids = () => arr(id(), 1000);
/** Coordinates the handler checks itself (and refuses with its own key: err.badDrawing). */
const numish = () => z.union([num(), str(NAME)]);

const grid = z.object({ size: num().nullish(), offsetX: num().nullish(), offsetY: num().nullish(), feet: num().nullish(), cols: num().nullish(), rows: num().nullish() });
const rewardLine = z.object({ kind: str(NAME), name: str(TEXT).nullish(), n: num().nullish(), per: num().nullish() });
/** 'party' or PC ids (the handlers say which they take). */
const rewardTo = z.union([str(NAME), ids()]).nullish();

export const worldActions = [
  // scenes.ts
  act('sceneAdd', {
    name: str(NAME),
    map: z.object({ url: str(URL), w: num(), h: num(), over: str(URL).optional() }).optional(),
    kit: z.object({ id: str(NAME), tiles: arr(num(), CELLS) }).nullish(),
    grid: grid.optional(),
    fog: bool().optional(),
    walls: arr(sq(), CELLS).optional(),
    low: arr(sq(), CELLS).optional(),
    entry: sq().nullish(),
    activate: bool().optional(),
    party: bool().optional(),
    now: bool().optional(),
    request: id().optional(),
  }),
  act('sceneUpdate', {
    id: id(),
    name: str(NAME).optional(),
    grid: grid.optional(),
    entry: sq().nullish(),
    fine: bool().optional(),
    space: str(NAME).nullish(),
    over: str(URL).nullish(),
    lair: bool().optional(),
  }),
  act('sceneRemove', { id: id() }),

  // drawings.ts
  act('draw', {
    kind: str(NAME),
    pts: arr(numish(), 5000),
    color: str(NAME).optional(),
    width: num().optional(),
    layer: str(NAME).optional(),
    text: str(TEXT).optional(),
    shape: str(NAME).optional(),
    sizeFt: num().optional(),
  }),
  act('eraseDrawing', { id: id() }),
  act('clearDrawings', { scope: str(NAME).optional(), layer: str(NAME).optional() }),
  act('measure', { from: arr(numish(), 10), to: arr(numish(), 10) }),

  // handouts.ts
  act('handoutCreate', { title: str(NAME).optional(), text: str(LONG).optional(), image: str(URL).optional(), show: bool().optional(), to: ids().nullish() }),
  act('handoutShow', { id: id(), to: ids().nullish() }),
  act('handoutRemove', { id: id() }),

  // rewards.ts
  act('reward', { title: str(NAME).optional(), text: str(LONG).nullish(), lines: arr(rewardLine, 100), to: rewardTo, choose: num().nullish() }),
  act('rewardTake', { id: id(), char: id(), picks: arr(num(), 100).optional() }),
  act('rewardRemove', { id: id() }),
  act('rewardDraft', { id: id().optional(), title: str(NAME).optional(), text: str(LONG).nullish(), lines: arr(rewardLine, 100).nullish(), to: rewardTo, choose: num().nullish() }),
  act('rewardDraftRemove', { id: id() }),
  act('rewardDraftGive', { id: id(), to: rewardTo }),

  // journal.ts
  act('questAdd', {
    title: str(NAME * 5),
    giver: str(NAME * 5).nullish(),
    text: str(LONG).nullish(),
    objectives: arr(str(TEXT), 500).optional(),
    rewards: str(LONG).nullish(),
    hidden: bool().optional(),
    dm: str(LONG).nullish(),
  }),
  act('questUpdate', {
    id: id(),
    title: str(NAME * 5).optional(),
    giver: str(NAME * 5).nullish(),
    text: str(LONG).nullish(),
    rewards: str(LONG).nullish(),
    dm: str(LONG).nullish(),
    status: str(NAME).optional(),
    update: str(LONG).optional(),
    addObjectives: arr(str(TEXT), 500).optional(),
    removeObjective: z.union([str(TEXT), num()]).optional(),
  }),
  act('questObjective', { id: id(), objective: z.union([str(TEXT), num()]), state: str(NAME).optional() }),
  act('questReveal', { id: id(), hidden: bool().optional() }),
  act('questRemove', { id: id() }),
  act('noteAdd', { title: str(NAME * 5).optional(), text: str(LONG).optional(), shared: bool().optional() }),
  act('noteUpdate', { id: id(), title: str(NAME * 5).optional(), text: str(LONG).optional(), shared: bool().optional(), remove: bool().optional() }),
  act('journalEntry', {
    id: id().optional(),
    kind: str(NAME).optional(),
    title: str(NAME * 5).optional(),
    text: str(LONG).optional(),
    libraryId: id().optional(),
    hidden: bool().optional(),
    remove: bool().optional(),
    request: id().optional(),
  }),
  act('journalDismiss', { libraryId: id() }),

  // library.ts (cleanTemplate checks the creature itself)
  act('libraryAdd', { npc: jsonObj(), request: id().optional() }),
  act('libraryUpdate', { id: id(), npc: jsonObj() }),
  act('libraryRemove', { id: id() }),
  act('aiRequest', { kind: str(NAME), text: str(LONG) }),
  act('aiRequestDone', { id: id(), ok: bool().optional(), result: str(TEXT).optional(), reason: str(TEXT).optional() }),

  // areas.ts
  act('area', {
    scene: id().optional(),
    id: id().optional(),
    name: str(NAME).optional(),
    cells: arr(sq(), CELLS).optional(),
    add: arr(sq(), CELLS).optional(),
    remove: arr(sq(), CELLS).optional(),
    rename: str(NAME).optional(),
  }),
  act('areaRemove', { scene: id().optional(), id: str(NAME) }),

  // light.ts
  act('light', {
    scene: id().optional(),
    level: str(NAME).optional(),
    add: z.object({ x: num(), y: num(), bright: num().optional(), dim: num().optional() }).optional(),
    remove: str(NAME).optional(),
    toggle: arr(sq(), CELLS).optional(),
    clear: bool().optional(),
  }),

  // time.ts
  act('setTime', {
    of: str(NAME).nullish(),
    text: str(TEXT).nullish(),
    day: z.union([num(), str(NAME)]).nullish(),
    addDays: num().optional(),
    step: num().optional(),
    date: z.object({ month: z.union([num(), str(NAME)]), date: num(), year: num().optional() }).nullish(),
    clear: bool().optional(),
  }),
  act('setCalendar', {
    weekdays: arr(str(NAME), 100).optional(),
    months: arr(z.object({ name: str(NAME), days: num() }), 100).optional(),
    year: z.union([num(), str(NAME)]).nullish(),
    era: str(NAME).nullish(),
    clear: bool().optional(),
  }),
  act('placeClock', { x: num().optional(), y: num().optional(), size: str(NAME).optional(), hidden: bool().optional() }),

  // sceneready.ts
  act('sceneReady', { ready: bool().optional() }),
  act('sceneGo', {}),
  act('sceneCancel', {}),
  act('sceneSettle', {}),

  // audio.ts
  act('emote', { token: id(), emote: str(NAME) }),
  act('music', { src: str(TEXT).optional(), volume: num().optional(), loop: bool().optional(), stop: bool().optional() }),
  act('ambience', { src: str(TEXT).optional(), on: bool().optional(), volume: num().optional(), stop: bool().optional() }),
  act('setVoice', { char: id(), voice: json().optional() }),

  // lobby.ts
  act('approve', { player: id(), always: bool().optional() }),
  act('deny', { player: id() }),
  act('kick', { player: id() }),

  // chat.ts
  act('dmChat', { text: str(LONG) }),
  act('aiReply', { text: str(LONG) }),

  // ask.ts (the handler words its own refusals for too many options or long labels)
  act('askDm', {
    question: str(TEXT),
    options: arr(z.object({ label: str(TEXT), description: str(TEXT).nullish() }), 20),
    context: str(LONG).nullish(),
  }),
  act('answerAsk', { id: id(), choice: num().optional(), text: str(LONG).optional() }),
] as const;
