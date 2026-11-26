// Display units (shared/units.ts): feet or metres (5 ft = 1.5 m), display only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distNum, distText, fmtDist, getUnits, keepUnits, metres, setUnits, unitsChosen } from '../shared/units.ts';
import { english, msg, setLang, t, tm } from '../shared/i18n/index.ts';

test('units: the German convention 5 ft = 1.5 m, rounded, decimal comma in German', () => {
  assert.deepEqual([5, 30, 60, 25, 1, 120].map(metres), [1.5, 9, 18, 7.5, 0.3, 36]);
  assert.equal(fmtDist(5, 'm', 'de'), '1,5 m');
  assert.equal(fmtDist(5, 'm', 'en'), '1.5 m');
  assert.equal(fmtDist(30, 'm', 'de'), '9 m');
  assert.equal(fmtDist(60, 'm', 'de'), '18 m');
  assert.equal(fmtDist(30, 'ft', 'en'), '30 ft');
  assert.equal(fmtDist(30, 'ft', 'de'), '30 Fuß');
  assert.equal(distNum(25, 'm', 'de'), '7,5');
  assert.equal(distNum(25, 'ft', 'de'), '25');
});

test('units: free text with feet converts (N feet, N-foot, N ft, ranges, sizes, German Fuß)', () => {
  const m = (s: string, l: 'en' | 'de' = 'en') => distText(s, 'm', l);
  assert.equal(m('Each creature in a 20-foot radius sphere'), 'Each creature in a 6 m radius sphere');
  assert.equal(m('You teleport up to 30 feet to a spot you can see.'), 'You teleport up to 9 m to a spot you can see.');
  assert.equal(m('a 1 foot gap'), 'a 0.3 m gap');
  assert.equal(m('Range 80/320 ft'), 'Range 24/96 m');
  assert.equal(m('darkvision 60 ft., passive Perception 10'), 'darkvision 18 m., passive Perception 10');
  assert.equal(m('20 x 15 squares · 100 x 75 ft'), '20 x 15 squares · 30 x 22.5 m');
  assert.equal(m('Zu weit: noch 25 ft', 'de'), 'Zu weit: noch 7,5 m');
  assert.equal(m('ein 20-Fuß-Radius', 'de'), 'ein 6-m-Radius');
  assert.equal(m('Reichweite 30 Fuß', 'de'), 'Reichweite 9 m');
  assert.equal(m('no distance here, 5 apples'), 'no distance here, 5 apples');
  assert.equal(distText('a 20-foot radius', 'ft', 'en'), 'a 20-foot radius'); // feet stay feet
});

test('units: t() and tm() show the chosen units, the default follows the language; English for the AI stays in feet', () => {
  setLang('en');
  setUnits(null);
  assert.equal(getUnits(), 'ft');
  assert.equal(t('map.ft', { ft: 30 }), '30 ft');
  setUnits('m');
  assert.equal(t('map.ft', { ft: 30 }), '9 m');
  assert.equal(t('hb.ranged', { near: 80, far: 320 }), 'Ranged 24/96 m');
  const refusal = msg('err.tooFarLeft', { ft: 10 });
  assert.equal(tm(refusal), 'Too far: 3 m left');
  assert.equal(english(refusal), 'Too far: 10 ft left'); // the AI and the server text: feet
  setUnits(null);
  setLang('de');
  assert.equal(getUnits(), 'm'); // German: metres unless chosen otherwise
  assert.equal(t('map.ft', { ft: 5 }), '1,5 m');
  setUnits('ft');
  assert.equal(t('map.ft', { ft: 5 }), '5 ft');
  setUnits(null);
  setLang('en');
});

test('units: a language switch by hand keeps the units on screen (keepUnits); only the first default follows the language', () => {
  setLang('en');
  setUnits(null);
  assert.equal(unitsChosen(), false);
  assert.equal(keepUnits(), 'ft');
  assert.equal(unitsChosen(), true);
  setLang('de');
  assert.equal(getUnits(), 'ft', 'feet stay feet after switching to German');
  setUnits('m');
  assert.equal(keepUnits(), 'm', 'a choice already made stays');
  setUnits(null);
  setLang('en');
});
