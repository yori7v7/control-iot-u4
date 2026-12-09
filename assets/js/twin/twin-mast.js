import { beam, box, cylinder, group, sideProfile } from './twin-geometry.js';

export function buildMast(root, p) {
  const mast = group(root, 'mast', 0, 0, 37);
  const fixed = group(mast, 'mast-fixed-rails');
  const inner = group(mast, 'mast-inner-rails');
  const carriage = group(mast, 'fork-carriage', 0, 0, 6);
  const guard = group(carriage, 'load-backrest');
  const forks = group(carriage, 'forks');

  box(fixed, 'lower-rail-mount', p.black, 24, 7, 7.6, 0, 5.9, 0.5, 1.1);
  box(fixed, 'crown', p.gunmetal, 26, 2.8, 8.4, 0, 57.7, 0, 0.65);
  box(fixed, 'crown-inset', p.black, 19, 0.75, 4.8, 0, 59, -0.3, 0.3);
  box(inner, 'inner-crossmember', p.black, 16, 2.5, 2.5, 0, 49, -0.2);
  box(inner, 'lower-crossmember', p.gunmetal, 18, 2.2, 2.7, 0, 21, 0.3);
  cylinder(inner, 'central-guide', p.black, 1.85, 27, 0, 31.5, -1.0);
  cylinder(inner, 'satin-guide-rod', p.chrome, 0.95, 14, 0, 47, -1);

  for (const side of [-1, 1]) {
    box(fixed, 'outer-upright', p.gunmetal, 3.5, 51.5, 5.5, side * 10.3, 31.5, -0.5);
    box(fixed, 'rail-return', p.steel, 0.85, 49, 1, side * 11.8, 31.5, 2.3, 0.18);
    box(inner, 'inner-upright', p.black, 2.1, 48, 2.9, side * 7.7, 31, 0);
    box(inner, 'slide-face', p.oilySteel, 0.85, 42, 0.65, side * 7.4, 31, 1.68, 0.14);
    cylinder(inner, 'top-guide-roller', p.black, 2, 3, side * 4.8, 54, 0, 'x');
    box(inner, 'roller-chain-guide', p.black, 1.35, 25, 1.1, side * 4.9, 40, 1.2, 0.16);
    for (let y = 28; y <= 52; y += 2) {
      box(inner, 'chain-link', p.oilySteel, 1.43, 0.42, 0.44, side * 4.9, y, 1.83, 0.10);
    }
    box(guard, 'carriage-side', p.steel, 2.5, 11.2, 3.2, side * 11.9, 10, 0.4);
    beam(guard, 'backrest-rounded-corner', p.steel, 1.75, 1.75,
      [side * 11.2, 40.4, 1.35], [side * 8.8, 42, 1.35], 0.7);
    beam(guard, 'backrest-side', p.steel, 1.75, 1.75,
      [side * 11.2, 15, 1.35], [side * 11.2, 41, 1.35], 0.65);
    box(guard, 'backrest-divider', p.steel, 1.35, 26.2, 1.35, side * 3.6, 28.8, 1.35, 0.43);
    cylinder(guard, 'carriage-bolt', p.chrome, 0.75, 0.45, side * 11.85, 8.4, 2.1, 'z', 12);
    sideProfile(forks, side < 0 ? 'fork-right' : 'fork-left', p.steel, [
      ['moveTo', 0.7, 11.9], ['lineTo', 2.1, 11.9], ['lineTo', 2.1, 6.7],
      ['quadraticCurveTo', 2.1, 5.8, 4.1, 5.8], ['lineTo', 33, 5.8],
      ['lineTo', 38.75, 5.20], ['lineTo', 38.75, 4.4], ['lineTo', 33, 3.9],
      ['lineTo', 3.6, 3.9], ['quadraticCurveTo', 0.7, 3.9, 0.7, 6.5],
    ], 4.1, side * 7.7, 0.25);
  }
  box(guard, 'lower-carriage-bar', p.chrome, 23.4, 2.8, 2.25, 0, 7.4, 1.3, 0.50);
  box(guard, 'upper-carriage-bar', p.steel, 23.4, 4.6, 2.1, 0, 14.5, 1.55, 0.54);
  for (const y of [23, 32.5, 42]) {
    box(guard, 'backrest-crossbar', p.steel, y === 42 ? 18.6 : 22.7, 1.45, 1.55, 0, y, 1.35, 0.52);
  }
}
