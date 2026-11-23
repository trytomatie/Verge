// Post-processing for the map ("post processing is king"): bloom on bright pixels (torches, fire, spell
// effects, glowing UI accents on the map), a warm colour grade and a vignette. Screen-space, so the cost
// doesn't grow with the map. Off with localStorage verge.fx = 'off' (slow GPUs). The bloom's strength
// follows the settings slider live (bloom.ts: 0 takes the bloom filter off, 1 = the look below, 2 = double).
import { ColorMatrixFilter, Sprite, Texture, type Application, type Container } from 'pixi.js';
import { AdvancedBloomFilter } from 'pixi-filters';
import { currentBloom } from './bloom.ts';

const BLOOM_SCALE = 0.8; // bloomScale at level 1

export const fxOn = () => {
  try {
    return localStorage.getItem('verge.fx') !== 'off';
  } catch {
    return true;
  }
};

function vignetteTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(128, 128, 60, 128, 128, 182);
  r.addColorStop(0, 'rgba(0,0,0,0)');
  r.addColorStop(0.65, 'rgba(10,6,4,0.18)');
  r.addColorStop(1, 'rgba(10,6,4,0.62)');
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 256);
  return Texture.from(c);
}

/** Adds the effects to `scene` (the map and its overlay, at the screen's origin; what sits outside it, like
 *  the speech bubbles, is drawn clean on top); call the returned function on every frame (it follows the screen size). */
export function addPostFx(app: Application, scene: Container) {
  if (!fxOn()) return () => {};
  const grade = new ColorMatrixFilter();
  grade.saturate(0.12, true);
  grade.contrast(0.06, true);
  // a touch warmer: lift red, ease blue
  grade.matrix = grade.matrix.map((v, i) => (i === 0 ? v * 1.04 : i === 12 ? v * 0.95 : v)) as typeof grade.matrix;
  const bloom = new AdvancedBloomFilter({ threshold: 0.62, bloomScale: BLOOM_SCALE, brightness: 1, blur: 6, quality: 5 });
  // at the screen's own resolution: the default (1) drew the whole map at half size on 2x screens and blurred the pixel art
  grade.resolution = bloom.resolution = 'inherit';
  scene.filters = [grade, bloom];
  const vignette = new Sprite(vignetteTexture());
  vignette.eventMode = 'none';
  scene.addChild(vignette);
  let level = -1;
  return () => {
    if (currentBloom() !== level) {
      level = currentBloom();
      bloom.bloomScale = BLOOM_SCALE * level;
      scene.filters = level > 0 ? [grade, bloom] : [grade];
    }
    scene.filterArea = app.screen;
    vignette.width = app.screen.width;
    vignette.height = app.screen.height;
    if (vignette.parent && scene.children.at(-1) !== vignette) scene.addChild(vignette); // stay on top
  };
}
