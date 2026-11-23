// The 3D dice: a row of low-poly dice rendered small (toon shading + a dark inverted-hull outline) into a
// canvas that CSS scales up pixelated. The tumble is faked: one of a few canned spins + bounces, ending
// in a fixed pose; the overlay writes the server's number over the settled die.
import * as THREE from 'three';

export const CELL = 56; // render pixels per die
export const TUMBLE = 1100; // ms until the dice have settled
export const HEIGHT = CELL * 1.5; // room above the dice for the bounce

const COLORS: Record<number, number> = { 4: 0x3f8f6a, 6: 0xd8cfb8, 8: 0x4a6fb5, 10: 0x8a55b8, 12: 0xc77a2e, 20: 0xb23a3a };

function shape(sides: number): THREE.BufferGeometry {
  if (sides === 4) return new THREE.TetrahedronGeometry(0.95);
  if (sides === 6) return new THREE.BoxGeometry(1.05, 1.05, 1.05);
  if (sides === 8) return new THREE.OctahedronGeometry(0.85);
  // a pentagonal bipyramid reads as a d10 at this size
  if (sides === 10) return new THREE.LatheGeometry([new THREE.Vector2(0, -0.85), new THREE.Vector2(0.75, 0), new THREE.Vector2(0, 0.85)], 5).toNonIndexed();
  if (sides === 12) return new THREE.DodecahedronGeometry(0.78);
  return new THREE.IcosahedronGeometry(0.8);
}

// canned tumbles: spin axis, turns, how far it drops and drifts; all end at rest
const TUMBLES = [
  { axis: [1, 0.3, 0.2], turns: 2.5, drop: 2.2, drift: -0.6 },
  { axis: [0.2, 1, 0.5], turns: 3, drop: 1.8, drift: 0.5 },
  { axis: [0.7, -0.4, 1], turns: 2, drop: 2.5, drift: 0.2 },
  { axis: [-0.5, 0.8, -0.3], turns: 3.5, drop: 2, drift: -0.3 },
];
const REST = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.45, 0.6, 0.1)); // a pose that shows several faces

// a ball dropped on the table: falls, then two smaller bounces (0..1 -> height factor)
function bounce(t: number) {
  if (t < 0.45) return 1 - (t / 0.45) ** 2;
  if (t < 0.75) return 0.22 * (1 - ((t - 0.6) / 0.15) ** 2);
  if (t < 0.92) return 0.06 * (1 - ((t - 0.835) / 0.085) ** 2);
  return 0;
}

export type DiceScene = { frame: (ms: number) => boolean; dispose: () => void };

/** Renders `dice` into `canvas` (CELL px per die). frame(ms since start) draws; false once settled. */
export function diceScene(canvas: HTMLCanvasElement, dice: { sides: number; dropped?: boolean }[]): DiceScene {
  const n = dice.length;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true });
  renderer.setPixelRatio(1);
  renderer.setSize(CELL * n, HEIGHT, false);
  const scene = new THREE.Scene();
  const half = n * 1.1;
  const camera = new THREE.OrthographicCamera(-half, half, 2.2, -1.1, 0.1, 20);
  camera.position.set(0, 0, 8);
  scene.add(new THREE.AmbientLight(0xffffff, 0.5));
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(-2, 3, 4);
  scene.add(sun);

  const tones = new THREE.DataTexture(new Uint8Array([60, 110, 170, 255]), 4, 1, THREE.RedFormat);
  tones.minFilter = tones.magFilter = THREE.NearestFilter;
  tones.needsUpdate = true;
  const outline = new THREE.MeshBasicMaterial({ color: 0x0c0b0f, side: THREE.BackSide });
  const owned: { dispose: () => void }[] = [tones, outline];

  const items = dice.map((d, i) => {
    const geo = shape(d.sides);
    const color = new THREE.Color(COLORS[d.sides] ?? COLORS[6]);
    if (d.dropped) color.lerp(new THREE.Color(0x3a3640), 0.6);
    const mat = new THREE.MeshToonMaterial({ color, gradientMap: tones });
    const mesh = new THREE.Mesh(geo, mat);
    const hull = new THREE.Mesh(geo, outline);
    hull.scale.setScalar(1.12);
    mesh.add(hull);
    const edges = new THREE.EdgesGeometry(geo, 1); // a dark line on every facet edge reads as pixel shading
    const edgeMat = new THREE.LineBasicMaterial({ color: color.clone().multiplyScalar(0.35) });
    mesh.add(new THREE.LineSegments(edges, edgeMat));
    owned.push(edges, edgeMat);
    scene.add(mesh);
    owned.push(geo, mat);
    const tb = TUMBLES[Math.floor(Math.random() * TUMBLES.length)];
    return { mesh, tb, axis: new THREE.Vector3(...tb.axis).normalize(), x: (i - (n - 1) / 2) * 2.2, delay: i * 70 };
  });

  const q = new THREE.Quaternion();
  return {
    frame(ms) {
      let busy = false;
      for (const it of items) {
        const t = Math.min(1, Math.max(0, (ms - it.delay) / (TUMBLE - it.delay)));
        if (t < 1) busy = true;
        const spin = (1 - t) ** 2.2; // fast, then damped to a stop
        q.setFromAxisAngle(it.axis, spin * it.tb.turns * Math.PI * 2);
        it.mesh.quaternion.copy(REST).premultiply(q);
        it.mesh.position.set(it.x + it.tb.drift * spin, -0.1 + bounce(t) * it.tb.drop, 0);
        const squash = t > 0.4 && t < 0.5 ? 0.88 : 1; // a squash frame on the first landing
        it.mesh.scale.set(1 / squash, squash, 1);
      }
      renderer.render(scene, camera);
      return busy;
    },
    dispose() {
      owned.forEach(o => o.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
