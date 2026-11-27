import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { defaultVoice, normSrc, normVoice, trackUrl, TRACKS, voiceOf } from '../shared/audio.ts';
import { de } from '../shared/i18n/de.ts';
import { en } from '../shared/i18n/en.ts';
import type { GameEvent } from '../shared/protocol.ts';
import { audioType, listAudio, musicLine, storeAudio } from '../server/audio.ts';
import { createTable } from '../server/table.ts';
import { eventFor, viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

function setup() {
  const events: GameEvent[] = [];
  const table = createTable(makeState(), { onEvent: e => events.push(e) });
  table.act(P1, { type: 'claim', char: 'wen' });
  return { table, events };
}

test('emote: players only for their own token, known emotes, rate-limited, no undo step', () => {
  const { table, events } = setup();
  assert.equal(table.act(P1, { type: 'emote', token: 'tz', emote: 'wave' }).errorKey, 'err.notYourToken');
  assert.equal(table.act(P1, { type: 'emote', token: 'tw', emote: 'moonwalk' }).errorKey, 'err.noEmote');
  assert.equal(table.act(P1, { type: 'emote', token: 'nope', emote: 'wave' }).errorKey, 'err.noToken');
  assert.equal(table.act(P1, { type: 'emote', token: 'tw', emote: 'cheer' }).ok, true);
  assert.deepEqual(events.at(-1), { type: 'emote', token: 'tw', emote: 'cheer' });
  assert.equal(table.act(P1, { type: 'emote', token: 'tw', emote: 'laugh' }).errorKey, 'err.emoteTooFast');
  // the DM side emotes for any token
  assert.equal(table.act(DM, { type: 'emote', token: 'tz', emote: 'angry' }).ok, true);
  assert.equal(events.length, 2);
});

test('emote events of hidden tokens never reach players', () => {
  const { table } = setup();
  const tz = Object.values(table.state.scenes.s1.tokens).find(t => t.id === 'tz')!;
  tz.hidden = true;
  assert.equal(eventFor(table.state, { type: 'emote', token: 'tz', emote: 'wave' }), null);
  assert.ok(eventFor(table.state, { type: 'emote', token: 'tw', emote: 'wave' }));
});

test('music and ambience: DM side only, valid sources, volumes, layers, stop', () => {
  const { table } = setup();
  assert.equal(table.act(P1, { type: 'music', src: 'proc:tavern' }).errorKey, 'err.notAllowed');
  assert.match(table.act(DM, { type: 'music', src: 'proc:polka' }).error!, /^src is proc:/);
  assert.match(table.act(DM, { type: 'music', src: '/c/audio/../../verge.config.json' }).error!, /^src is proc:/);
  assert.equal(table.act(AI, { type: 'music', src: 'proc:tavern' }).ok, true);
  assert.deepEqual(table.state.audio?.music, { src: 'proc:tavern', volume: 0.6, loop: true });
  assert.equal(table.act(DM, { type: 'music', src: 'proc:tavern', volume: 2 }).ok, true);
  assert.equal(table.state.audio?.music?.volume, 1);
  assert.equal(table.act(DM, { type: 'music', src: '/c/audio/my-song-0a1b2c3d.ogg', loop: false }).ok, true);
  assert.deepEqual(table.state.audio?.music, { src: '/c/audio/my-song-0a1b2c3d.ogg', volume: 0.6, loop: false });

  for (const m of ['rain', 'fire', 'night', 'forest']) assert.equal(table.act(DM, { type: 'ambience', src: `proc:${m}` }).ok, true);
  assert.match(table.act(DM, { type: 'ambience', src: 'proc:dungeon' }).error!, /At most 4/);
  assert.equal(table.act(DM, { type: 'ambience', src: 'proc:rain', volume: 0.2 }).ok, true);
  assert.equal(table.state.audio?.ambience.find(x => x.src === 'proc:rain')?.volume, 0.2);
  assert.equal(table.act(DM, { type: 'ambience', src: 'proc:fire', on: false }).ok, true);
  assert.deepEqual(table.state.audio?.ambience.map(x => x.src), ['proc:rain', 'proc:night', 'proc:forest']);
  // players see what plays (their clients play it)
  assert.equal(viewFor(table.state, { role: 'player', id: 'p1' }).audio?.ambience.length, 3);
  assert.equal(table.act(DM, { type: 'ambience', stop: true }).ok, true);
  assert.equal(table.act(DM, { type: 'music', stop: true }).ok, true);
  assert.deepEqual(table.state.audio, { ambience: [] });
});

test('built-in tracks: track:<id> plays, unknown ids refused, every track has its file, name and the AI sees it', () => {
  const { table } = setup();
  assert.equal(table.act(AI, { type: 'music', src: 'track:violin-rush' }).ok, true);
  assert.equal(table.state.audio?.music?.src, 'track:violin-rush');
  assert.match(table.act(DM, { type: 'music', src: 'track:polka' }).error!, /track:<[^>]*\bvillage\b/);
  assert.equal(normSrc('track:../../verge.config'), null);
  assert.equal(trackUrl('track:skirmish'), '/assets/music/skirmish.ogg');
  for (const tr of TRACKS) {
    assert.ok(fs.existsSync(path.join(import.meta.dirname, '..', 'assets', 'music', `${tr.id}.ogg`)), `assets/music/${tr.id}.ogg`);
    assert.ok(en[`track.${tr.id}`] && de[`track.${tr.id}`], `track.${tr.id} translated`);
  }
  // look_at_table's line: what plays, and a nudge when a fight runs without battle music
  assert.equal(musicLine({ audio: { music: { src: 'track:village', volume: 0.6, loop: true }, ambience: [] } }), 'Music: village');
  assert.match(musicLine({ audio: { music: { src: 'track:village', volume: 0.6, loop: true }, ambience: [] }, combat: {} }), /play a battle track/);
  assert.equal(musicLine({ audio: { music: { src: 'track:cathedral-boss', volume: 0.6, loop: true }, ambience: [{ src: 'proc:rain', volume: 0.5, loop: true }] }, combat: {} }), 'Music: cathedral-boss; ambience: rain');
  assert.equal(musicLine({}), 'Music: none');
});

test('voices: defaults by name and size, validation, who may set them, players hear NPC voices', () => {
  const small = defaultVoice('Snikkle', 'small'), big = defaultVoice('Snikkle', 'huge');
  assert.ok(small.pitch > big.pitch * 3);
  assert.deepEqual(defaultVoice('Snikkle', 'small'), small); // the same name always sounds the same
  assert.equal(defaultVoice('Bones', 'medium', 'undead').wave, 'noise');
  assert.ok(defaultVoice('Pip', undefined, 'Halfling').pitch > defaultVoice('Pip').pitch);
  assert.equal(normVoice({ pitch: 5, wave: 'square', rate: 9 })?.pitch, 60);
  assert.equal(normVoice({ pitch: 200, wave: 'kazoo' }), null);
  assert.equal(normSrc('proc:night'), 'proc:night');
  assert.equal(normSrc('https://example.com/a.mp3'), null);

  const { table } = setup();
  assert.equal(table.act(P1, { type: 'setVoice', char: 'zib', voice: { pitch: 300, wave: 'square', rate: 1 } }).errorKey, 'err.notAllowed');
  assert.equal(table.act(P1, { type: 'setVoice', char: 'wen', voice: { pitch: 700, wave: 'triangle', rate: 1.5 } }).ok, true);
  assert.deepEqual(table.state.characters.wen.sheet.voice, { pitch: 700, wave: 'triangle', rate: 1.5 });
  assert.match(table.act(DM, { type: 'setVoice', char: 'wen', voice: { pitch: 'high' } }).error!, /^voice is/);
  assert.equal(table.act(DM, { type: 'setVoice', char: 'wen', voice: null }).ok, true);
  assert.equal(table.state.characters.wen.sheet.voice, undefined);
  // an NPC's voice comes to players filled in (they have no library to work out its size)
  table.state.library.kob.size = 'small';
  const placed = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 }).data as { char: string };
  const seen = viewFor(table.state, { role: 'player', id: 'p1' }).characters[placed.char];
  assert.deepEqual(seen.sheet.voice, defaultVoice('Kobold', 'small'));
  assert.deepEqual(seen.sheet.voice, voiceOf(table.state, table.state.characters[placed.char]));
});

test('uploaded audio: magic bytes, size limit, stored and listed', () => {
  const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(40)]);
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(30)]);
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(40)]);
  assert.deepEqual([audioType(ogg), audioType(wav), audioType(mp3), audioType(Buffer.from('<html><script>alert(1)'))], ['ogg', 'wav', 'mp3', null]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-audio-'));
  try {
    assert.equal(storeAudio(dir, Buffer.from('not audio at all'), 'x.mp3'), 'Not an MP3, OGG or WAV file');
    assert.match(String(storeAudio(dir, Buffer.alloc(21 * 1024 * 1024), 'big.mp3')), /limited to 20 MB/);
    const r = storeAudio(dir, ogg, 'Tavern Song!.mp3');
    assert.ok(typeof r !== 'string');
    assert.match(r.src, /^\/c\/audio\/tavern-song-[0-9a-f]{8}\.ogg$/); // the type from the bytes, not the name
    assert.equal(normSrc(r.src), r.src);
    assert.deepEqual(listAudio(dir).map(f => f.src), [r.src]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
