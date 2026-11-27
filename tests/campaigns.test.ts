import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BACKUPS_KEEP, campaignStore, emptyState, slug } from '../server/campaigns.ts';
import { campaignDir, load, ROOT } from '../server/store.ts';

const SEED = 'guild-of-last-resort';
const fresh = () => campaignStore(fs.mkdtempSync(path.join(os.tmpdir(), 'verge-camps-')));

test('campaigns: list shows the built-in seed; create empty and from a template', () => {
  const c = fresh();
  assert.deepEqual(c.list().map(x => [x.id, x.seed, x.saved]), [[SEED, true, false]]);
  assert.equal(c.create('  '), 'Give the campaign a name');
  assert.match(String(c.create('X', 'nope')), /No campaign/);
  const empty = c.create('Lost Mine!') as { id: string };
  assert.equal(empty.id, 'lost-mine');
  const e = c.read('lost-mine');
  assert.equal(e.campaign.name, 'Lost Mine!');
  assert.equal(Object.keys(e.scenes).length, 1);
  assert.equal(Object.keys(e.characters).length, 0);
  assert.equal(e.settings.allowCreate, true, 'no PCs to pick: players may create their own');
  assert.equal((c.create('Lost Mine') as { id: string }).id, 'lost-mine-2', 'ids stay unique');
  const t = c.create('Guild 2', SEED) as { id: string };
  const g = c.read(t.id);
  assert.equal(Object.keys(g.characters).filter(id => g.characters[id].kind === 'pc').length, 5);
  assert.deepEqual(g.players, {});
  assert.equal(g.settings.allowCreate, c.read(SEED).settings.allowCreate, "a template copy keeps the template's setting");
  assert.equal(g.campaign.id, t.id);
  // the maps came along (they are served from the save folder now)
  const url = Object.values(g.scenes).find(s => s.map)!.map!.url;
  const exp = c.exportOf(t.id);
  assert.ok(typeof exp !== 'string' && exp.files[url.slice(3)], url);
});

test('campaigns: duplicate keeps players; delete needs another active campaign and keeps seeds', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-camps-'));
  const c = campaignStore(dir);
  const a = c.create('Alpha') as { id: string };
  const s = c.read(a.id);
  s.players.p1 = { id: 'p1', name: 'Chris' };
  fs.writeFileSync(path.join(dir, a.id, 'state.json'), JSON.stringify(s));
  const d = c.duplicate(a.id, 'Alpha copy') as { id: string };
  assert.equal(c.read(d.id).campaign.name, 'Alpha copy');
  assert.equal(c.read(d.id).players.p1.name, 'Chris');
  assert.equal(c.remove(a.id, a.id), 'Switch to another campaign before deleting this one');
  assert.deepEqual(c.remove(a.id, SEED), { reset: false });
  assert.ok(!c.exists(a.id));
  assert.match(String(c.remove(SEED, d.id)), /nothing to delete/);
  assert.ok(c.exists(SEED));
});

test('campaigns: Reset keeps the old save (history too) as a backup; Restore brings it back and can be undone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-camps-'));
  const c = campaignStore(dir);
  const other = c.create('Other') as { id: string };
  // the built-in campaign has been played: a save with players and a history copy
  const s = c.read(SEED);
  s.players.p1 = { id: 'p1', name: 'Chris' };
  fs.mkdirSync(path.join(dir, SEED, 'history'), { recursive: true });
  fs.writeFileSync(path.join(dir, SEED, 'state.json'), JSON.stringify(s));
  fs.writeFileSync(path.join(dir, SEED, 'history', 'h1.json'), '{}');
  assert.equal(c.list().find(x => x.id === SEED)?.backup, undefined);

  assert.deepEqual(c.remove(SEED, other.id), { reset: true });
  assert.ok(!fs.existsSync(path.join(dir, SEED, 'state.json')), 'reset: the seed again');
  assert.deepEqual(c.read(SEED).players, {});
  const info = c.list().find(x => x.id === SEED)!;
  assert.ok(info.backup && info.backup <= Date.now(), 'the list says when the backup was made');
  assert.ok(!c.list().some(x => x.id.startsWith('.')), 'the backups folder is no campaign');

  assert.equal(c.restore(SEED, SEED), 'Switch to another campaign before restoring this one');
  assert.equal(c.restore(other.id, SEED), 'This campaign has no backup');
  assert.deepEqual(c.restore(SEED, other.id), { id: SEED });
  assert.equal(c.read(SEED).players.p1.name, 'Chris', 'the old save is back');
  assert.ok(fs.existsSync(path.join(dir, SEED, 'history', 'h1.json')), 'with its history');

  // played after the reset, then restored: the newer save becomes the backup, so restoring again swaps back
  assert.deepEqual(c.remove(SEED, other.id), { reset: true });
  const fresh2 = c.read(SEED);
  fresh2.notes = 'played after the reset';
  fs.mkdirSync(path.join(dir, SEED), { recursive: true });
  fs.writeFileSync(path.join(dir, SEED, 'state.json'), JSON.stringify(fresh2));
  assert.deepEqual(c.restore(SEED, other.id), { id: SEED });
  assert.equal(c.read(SEED).players.p1?.name, 'Chris');
  assert.deepEqual(c.restore(SEED, other.id), { id: SEED });
  assert.equal(c.read(SEED).notes, 'played after the reset');

  // at most BACKUPS_KEEP old saves per campaign
  for (let i = 0; i < 5; i++) {
    fs.mkdirSync(path.join(dir, SEED), { recursive: true });
    fs.writeFileSync(path.join(dir, SEED, 'state.json'), JSON.stringify(c.read(SEED)));
    c.remove(SEED, other.id);
  }
  assert.equal(fs.readdirSync(path.join(dir, '.backups', SEED)).length, BACKUPS_KEEP);
  // a custom campaign without a seed is still deleted for good
  assert.deepEqual(c.remove(other.id, SEED), { reset: false });
  assert.ok(!fs.existsSync(path.join(dir, '.backups', other.id)));
});

test('campaigns: export and import round trip; import refuses junk and paths outside', () => {
  const c = fresh();
  const a = c.create('Alpha') as { id: string };
  const exp = c.exportOf(a.id);
  assert.ok(typeof exp !== 'string');
  exp.files['maps/m.png'] = Buffer.from('png!').toString('base64');
  exp.files['../../evil.txt'] = Buffer.from('x').toString('base64');
  exp.files['state.json'] = Buffer.from('{}').toString('base64');
  const back = JSON.parse(JSON.stringify(exp)); // through JSON, like a file
  const r = c.importFrom(back) as { id: string };
  assert.equal(r.id, 'alpha-2');
  const again = c.exportOf(r.id);
  assert.ok(typeof again !== 'string');
  assert.equal(Buffer.from(again.files['maps/m.png'], 'base64').toString(), 'png!');
  assert.ok(!fs.existsSync(path.join(os.tmpdir(), 'evil.txt')), 'nothing lands outside the save folder');
  assert.ok(again.files['evil.txt'], '"../" is cut off, the file stays inside');
  assert.equal(c.read(r.id).campaign.name, 'Alpha');
  assert.equal(c.importFrom({ hello: 1 }), 'Not a Verge campaign export');
  assert.equal(slug('Über die Brücke!'), 'uber-die-brucke');
});

test('campaigns: built-in seeds and custom seeds (a second folder); a built-in id wins, the clash is logged', () => {
  const saves = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-camps-'));
  const custom = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-custom-'));
  const seed = (id: string, name: string) => {
    const s = emptyState(id, name);
    fs.mkdirSync(path.join(custom, id, 'maps'), { recursive: true });
    fs.writeFileSync(path.join(custom, id, 'campaign.json'), JSON.stringify(s));
    fs.writeFileSync(path.join(custom, id, 'maps', 'm.png'), 'png');
  };
  seed('grim', 'Grim Tales');
  seed(SEED, 'Not the guild'); // same id as the built-in
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (m: string) => void warned.push(m);
  let c: ReturnType<typeof campaignStore>;
  let list;
  try {
    c = campaignStore(saves, undefined, custom);
    list = c.list();
    c.list();
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(list.map(x => [x.id, x.builtIn, x.seed, x.saved]), [['grim', false, true, false], [SEED, true, true, false]]);
  assert.notEqual(list[1].name, 'Not the guild', 'the built-in one is used');
  assert.equal(warned.length, 1, 'logged once');
  assert.match(warned[0], new RegExp(`"${SEED}" is both a built-in and a custom campaign`));
  assert.equal(c.read('grim').campaign.name, 'Grim Tales');
  assert.equal(campaignDir('grim', [path.join(ROOT, 'campaigns'), custom]), path.join(custom, 'grim'));
  assert.equal(load('grim', saves, [path.join(ROOT, 'campaigns'), custom]).campaign.name, 'Grim Tales');
  // a custom seed without a save is not deleted from the app (the DM removes its folder)
  assert.match(String(c.remove('grim', SEED)), /remove its folder/);
  // a copy of a custom campaign is a save with its files
  const t = c.create('Grim 2', 'grim') as { id: string };
  assert.ok(fs.existsSync(path.join(saves, t.id, 'maps', 'm.png')));
  assert.equal(c.list().find(x => x.id === t.id)?.builtIn, false, 'save-only campaigns count as custom');
  // without a custom folder only the built-in one is listed
  assert.deepEqual(campaignStore(fs.mkdtempSync(path.join(os.tmpdir(), 'verge-camps-'))).list().map(x => x.id), [SEED]);
});

test('save states: a copy keeps its first game as Start; save, load (the game it replaces kept), delete; a seed lists its Start', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-camps-'));
  const c = campaignStore(dir);
  const a = c.create('Alpha', SEED) as { id: string };
  const states = () => c.states(a.id) as { id: string; name: string; auto?: boolean; start?: boolean }[];
  assert.deepEqual(states().map(x => x.name), ['Start'], 'a template copy keeps its first game');
  assert.ok(!states()[0].start, 'a file, not the seed');
  assert.equal(c.list().find(x => x.id === a.id)?.states, 1);
  // play on, save a state, play on more
  const s = c.read(a.id);
  s.log.push({ n: 1, t: 1, kind: 'say', text: 'Before the mines' } as never);
  fs.writeFileSync(path.join(dir, a.id, 'state.json'), JSON.stringify(s));
  const mines = c.saveState(a.id, 'Before the mines') as { id: string };
  s.log.push({ n: 2, t: 2, kind: 'say', text: 'Deep in the mines' } as never);
  fs.writeFileSync(path.join(dir, a.id, 'state.json'), JSON.stringify(s));
  assert.equal(c.loadState(a.id, mines.id, a.id), 'The open campaign loads through the table (app.ts)');
  assert.deepEqual(c.loadState(a.id, mines.id, SEED), { id: a.id });
  assert.deepEqual(c.read(a.id).log.map(e => e.text), ['Before the mines']);
  assert.equal(c.read(a.id).campaign.id, a.id);
  const auto = states().find(x => x.auto)!;
  assert.equal(auto.name, 'Before loading "Before the mines"', 'the game it replaced is kept');
  c.loadState(a.id, auto.id, SEED);
  assert.deepEqual(c.read(a.id).log.map(e => e.text), ['Before the mines', 'Deep in the mines'], 'and loads back');
  // load Start: the first game again
  c.loadState(a.id, states().find(x => x.name === 'Start')!.id, SEED);
  assert.deepEqual(c.read(a.id).log, []);
  // delete; rename keeps an automatic one for good
  assert.deepEqual(c.deleteState(a.id, mines.id), { id: mines.id });
  assert.ok(!states().some(x => x.id === mines.id));
  assert.equal(c.deleteState(a.id, 'nope'), 'No such save state');
  const a2 = states().find(x => x.auto)!;
  c.renameState(a.id, a2.id, 'Keep this');
  assert.equal(states().find(x => x.id === a2.id)?.auto, undefined);
  // only the newest automatic ones are kept
  for (let i = 0; i < 8; i++) c.loadState(a.id, states().find(x => x.name === 'Start')!.id, SEED);
  assert.equal(states().filter(x => x.auto).length, 5);
  // a seed campaign lists its Start (the seed, fresh); deleting a campaign drops its states
  assert.deepEqual((c.states(SEED) as { id: string }[]).map(x => x.id), ['start']);
  assert.equal(c.deleteState(SEED, 'start'), 'The Start of a campaign stays');
  const g = c.stateGame(SEED, 'start');
  assert.ok(typeof g !== 'string' && Object.keys(g.players).length === 0 && g.campaign.id === SEED);
  assert.deepEqual(c.remove(a.id, SEED), { reset: false });
  assert.ok(!fs.existsSync(path.join(dir, '.states', a.id)), 'its save states go with it');
  assert.deepEqual(c.list().map(x => x.id), [SEED], 'the .states folder is no campaign');
});
