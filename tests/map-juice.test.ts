import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bannerPose, camEase, camNeeded, dodge, drawIn, dustDue, easeOutBack, easeOutCubic, HITSTOP_MS, knockback, landSquash, numberPose, shake, tagPose, turnBounce } from '../client/src/map/anim.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('juice: easing curves start at 0, end at 1 and clamp', () => {
  near(easeOutCubic(0), 0);
  near(easeOutCubic(1), 1);
  near(easeOutCubic(2), 1);
  near(easeOutCubic(-1), 0);
  near(easeOutBack(0), 0);
  near(easeOutBack(1), 1);
  assert.ok(easeOutBack(0.7) > 1); // overshoots
});

test('juice: knockback goes out fast, comes back, crits push further and are over in time', () => {
  near(knockback(0), 0);
  assert.ok(knockback(60) > knockback(20));
  assert.ok(knockback(60, true) > knockback(60));
  assert.ok(knockback(150) < knockback(60));
  near(knockback(260), 0);
  near(knockback(320, true), 0);
  near(knockback(-5), 0);
  near(knockback(NaN), 0);
  assert.ok(knockback(60, true) <= 0.2); // a few px, not a shove across the square
});

test('juice: everything but banners is snappy (under ~400 ms)', () => {
  assert.ok(HITSTOP_MS <= 80);
  for (const t of [400, 500]) {
    near(knockback(t, true), 0);
    near(dodge(t), 0);
    near(turnBounce(t), 0);
    assert.deepEqual(shake(t, 160), { x: 0, y: 0 });
    assert.deepEqual(landSquash(t), { x: 1, y: 1 });
  }
  near(camEase(380), 1);
  near(drawIn(160), 1);
});

test('juice: dodge sways and returns; bounce hops once', () => {
  assert.ok(dodge(130) > 0.1);
  near(dodge(0), 0);
  assert.ok(turnBounce(96) > 0.1);
  near(turnBounce(0), 0);
});

test('juice: screen shake decays to nothing', () => {
  const a = shake(10, 160, 5), b = shake(140, 160, 5);
  assert.ok(Math.hypot(a.x, a.y) <= 5);
  assert.ok(Math.hypot(b.x, b.y) < 0.2);
});

test('juice: landing squash flattens then recovers', () => {
  const m = landSquash(90);
  assert.ok(m.y < 0.95 && m.x > 1.03);
  assert.deepEqual(landSquash(-1), { x: 1, y: 1 });
});

test('juice: damage numbers pop, arc to the side, fade; reduced numbers only rise and fade', () => {
  const d = 900;
  const p0 = numberPose(0, d, 1), pop = numberPose(90, d, 1), mid = numberPose(380, d, 1), end = numberPose(d, d, 1);
  assert.ok(p0.s < 1 && pop.s > 1.2);
  near(mid.s, 1);
  assert.ok(mid.x > 0 && mid.y < -0.3);
  assert.ok(numberPose(380, d, -1).x < 0);
  near(end.a, 0);
  assert.ok(numberPose(90, d, 1, { crit: true }).s > pop.s);
  assert.ok(numberPose(380, d, 1, { crit: true }).y < mid.y);
  const heal = numberPose(450, d, 1, { heal: true });
  near(heal.x, 0);
  assert.ok(heal.y < -0.5);
  const r = numberPose(90, d, 1, { reduced: true, crit: true });
  assert.deepEqual([r.x, r.s], [0, 1]);
  assert.ok(r.y < 0);
});

test('juice: tags drift off sideways and fade', () => {
  const a = tagPose(300, 800, 1), b = tagPose(300, 800, -1);
  assert.ok(a.x > 0 && b.x < 0 && a.y < 0);
  near(tagPose(800, 800, 1).a, 0);
  assert.equal(tagPose(300, 800, 1, true).x, 0);
});

test('juice: the turn banner swooshes in from the left and out to the right; reduced fades in place', () => {
  const d = 1300;
  assert.ok(bannerPose(0, d).x < -0.5);
  near(bannerPose(180, d).x, 0, 0.001);
  near(bannerPose(600, d).a, 1);
  assert.ok(bannerPose(d - 50, d).x > 0.2);
  near(bannerPose(d, d).a, 0);
  assert.equal(bannerPose(50, d, true).x, 0);
  assert.ok(bannerPose(50, d, true).a > 0 && bannerPose(50, d, true).a < 1);
});

test('juice: the camera eases only to tokens off-screen or near the edge', () => {
  assert.equal(camNeeded(500, 400, 1000, 800), false);
  assert.equal(camNeeded(-20, 400, 1000, 800), true);
  assert.equal(camNeeded(960, 400, 1000, 800), true);
  assert.equal(camNeeded(500, 790, 1000, 800), true);
  assert.equal(camNeeded(200, 200, 1000, 800), false);
});

test('juice: footstep dust is throttled', () => {
  assert.equal(dustDue(1000, 900), false);
  assert.equal(dustDue(1300, 1000), true);
});
