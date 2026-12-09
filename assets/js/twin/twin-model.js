import { Group, MeshStandardMaterial, TorusGeometry } from 'three';
import { beam, box, cylinder, group, mesh, sideProfile } from './twin-geometry.js';
import { buildMast } from './twin-mast.js';
import { buildWheel } from './twin-wheels.js';

export const MODEL_DIMENSIONS = Object.freeze({ length: 0.125, width: 0.035, height: 0.060 });
export const MODEL_NAME = 'HJ2025-1D';
export const MODEL_VERSION = '0.1.0';

function createPalette() {
  const finishes = {
    yellow: [0xed9a0a, 0.13, 0.35],
    edgeYellow: [0xffba27, 0.12, 0.28],
    black: [0x202124, 0.10, 0.63],
    rubber: [0x15151a, 0.00, 0.86],
    tread: [0x24242a, 0.00, 0.83],
    upholstery: [0x29282e, 0.00, 0.75],
    gunmetal: [0x3a3b42, 0.38, 0.49],
    steel: [0x949798, 0.56, 0.42],
    oilySteel: [0x5b6168, 0.54, 0.49],
    chrome: [0xc7ced4, 0.76, 0.25],
    rim: [0xa3a8b0, 0.67, 0.34],
    lamp: [0xece7cd, 0.17, 0.24],
    redLens: [0xa82726, 0.20, 0.31],
  };
  return Object.fromEntries(Object.entries(finishes).map(([name, [color, metalness, roughness]]) =>
    [name, new MeshStandardMaterial({ name, color, metalness, roughness })]));
}

function buildBody(root, p) {
  const body = group(root, 'bodywork');
  const counterweight = group(body, 'rear-counterweight');
  // The body profile arches over both tire envelopes.
  const apron = [
    ['moveTo', 34, 12], ['quadraticCurveTo', 36, 22.3, 30, 23.5],
    ['quadraticCurveTo', 21, 26, 13.5, 21.4], ['lineTo', 7, 17.8],
    ['lineTo', -1.2, 20.5], ['lineTo', -14.2, 33.4],
    ['quadraticCurveTo', -24, 38, -35, 35], ['quadraticCurveTo', -42.4, 33.5, -42.4, 27],
    ['lineTo', -42.4, 4.8], ['lineTo', -39.3, 4.8],
    ['lineTo', -39.3, 8], ['quadraticCurveTo', -39, 17.3, -30, 17.3],
    ['quadraticCurveTo', -20.3, 17.3, -20.3, 7.8], ['lineTo', -20.3, 4.7],
    ['lineTo', 13.6, 4.7], ['lineTo', 13.6, 9.4],
    ['quadraticCurveTo', 14.5, 20.3, 25, 20.3], ['quadraticCurveTo', 34, 20.3, 34, 12],
  ];
  const vent = [
    ['moveTo', -42.2, 29.6], ['quadraticCurveTo', -37.7, 31.6, -30.3, 29.4],
    ['lineTo', -31.2, 27.1], ['lineTo', -42.2, 27.1],
  ];
  for (const side of [-1, 1]) {
    sideProfile(body, 'molded-side-and-wheel-arches', p.yellow, apron, 5.2, side * 12.25);
    sideProfile(body, 'rear-side-air-inlet', p.black, vent, 0.65, side * 14.85, 0.21);
    sideProfile(body, 'lower-side-air-inlet', p.black, [
      ['moveTo', -41.75, 25.9], ['lineTo', -37.4, 25.9], ['lineTo', -38.3, 23.3],
      ['lineTo', -41.75, 23.3],
    ], 0.56, side * 14.86, 0.16);
    sideProfile(body, 'recessed-cab-sill-trim', p.gunmetal, [
      ['moveTo', 10.5, 19.45], ['lineTo', 6.9, 17.9], ['lineTo', -1.1, 20.6],
      ['lineTo', -13.9, 33.2], ['lineTo', -15.6, 31.9], ['lineTo', -14.7, 27.8],
      ['lineTo', -4.0, 17.1], ['lineTo', 4.3, 15.5],
    ], 0.78, side * 14.83, 0.20);
    box(body, 'boarding-step', p.gunmetal, 2, 2.65, 14.2, side * 12.8, 16.4, 4, 0.42);
    for (const z of [-1, 2, 5, 8]) {
      box(body, 'step-grip', p.oilySteel, 1.55, 0.28, 0.8, side * 13, 17.85, z, 0.12);
    }
    for (const z of [-20.7, -18.7, -16.7]) {
      const mark = box(body, 'molded-side-detail', p.edgeYellow, 0.36, 2.7, 0.75, side * 15, 26.9, z, 0.12);
      mark.rotation.x = -0.44;
    }
  }
  sideProfile(counterweight, 'rounded-rear-shell', p.yellow, [
    ['moveTo', -42.05, 7], ['lineTo', -42.05, 27], ['quadraticCurveTo', -42.05, 35.7, -32, 35.6],
    ['lineTo', -15, 34.5], ['lineTo', -13.5, 30], ['lineTo', -21, 26], ['lineTo', -21, 17.2],
    ['lineTo', -36, 16.6], ['lineTo', -36, 7],
  ], 24, 0, 0.55);
  box(counterweight, 'rear-vent-housing', p.black, 18.4, 3.1, 0.7, 0, 26.9, -42.58, 0.32);
  for (const y of [26.3, 27.0, 27.7]) {
    box(counterweight, 'rear-vent-slat', p.gunmetal, 16.6, 0.22, 0.12, 0, y, -42.94, 0.055);
  }
  for (const x of [-9.5, 9.5]) {
    box(counterweight, 'rear-lamp-bezel', p.black, 3.3, 2.2, 0.55, x, 22.4, -42.68, 0.24);
    box(counterweight, 'rear-lens', p.redLens, 2.2, 1.27, 0.14, x, 22.4, -42.93, 0.065);
  }
  box(counterweight, 'rear-lower-bumper', p.black, 24.2, 4.1, 1.4, 0, 7.55, -42.3, 0.6);
}

function buildCab(root, p) {
  const cab = group(root, 'cab');
  const guard = group(cab, 'overhead-guard');
  const seat = group(cab, 'seat', 0, 26, -11);
  const console = group(cab, 'steering-console');
  box(cab, 'floor-pan', p.black, 23, 2.7, 27.5, 0, 16.4, -0.5, 0.76);
  box(cab, 'operator-platform', p.gunmetal, 21, 2.2, 19, 0, 18.7, 1.5);
  box(seat, 'seat-base', p.black, 12, 6.9, 10, 0, -3.9, 0, 0.68);
  box(seat, 'seat-cushion', p.upholstery, 12.3, 2.7, 11.1, 0, 0.6, 0.1, 1.2);
  const seatBack = box(seat, 'seat-back', p.upholstery, 10.6, 13.4, 3.1, 0, 6.8, -4.8, 1.38);
  seatBack.rotation.x = -0.11;
  box(seat, 'backrest-pad', p.gunmetal, 6.8, 9.4, 0.6, 0, 7.2, -3.18, 0.29).rotation.x = -0.11;
  box(seat, 'seat-side-lever', p.gunmetal, 1.12, 1.24, 4.1, -6.3, -0.86, 0.6, 0.17);

  for (const side of [-1, 1]) {
    const x = side * 12.1;
    sideProfile(cab, 'dark-cab-sill', p.gunmetal, [
      ['moveTo', 13.5, 19.0], ['lineTo', 12.7, 23.7], ['lineTo', -5, 23.7],
      ['lineTo', -15.8, 31], ['lineTo', -17.4, 29], ['lineTo', -3.3, 17.0], ['lineTo', 2.3, 17.4],
    ], 3.1, x);
    beam(guard, 'front-raked-post', p.steel, 2.8, 3.6, [x, 23, 17.6], [x, 58.2, 5.5], 0.49);
    beam(guard, 'rear-post-upper', p.steel, 2.8, 3.7, [x, 30, -23.5], [x, 58.2, -22], 0.49);
    beam(guard, 'rear-post-return', p.steel, 2.8, 3.7, [x, 23, -18.6], [x, 30.6, -23.5], 0.49);
    box(guard, 'roof-side-rail', p.steel, 3.2, 2.4, 35, x, 58.8, -8.55, 0.80);
    box(guard, 'roof-corner-mount', p.gunmetal, 4, 3.8, 3.3, x, 52.2, 7.4, 0.58);
    box(guard, 'work-lamp-housing', p.black, 3.7, 2.75, 2.5, x, 51.8, 9.25, 0.56);
    box(guard, 'work-lamp-lens', p.lamp, 2.7, 1.8, 0.38, x, 51.8, 10.45, 0.17);
  }
  box(guard, 'ribbed-roof-main-panel', p.gunmetal, 25.3, 1.65, 19.5, 0, 59.02, -16.1, 0.60);
  box(guard, 'roof-rear-crossrail', p.steel, 26.4, 2.25, 3, 0, 58.8, -24.5, 0.70);
  box(guard, 'roof-front-crossrail', p.steel, 26.3, 2.25, 3.2, 0, 57.95, 7.8, 0.7);
  for (const x of [-8.6, -4.3, 0, 4.3, 8.6]) {
    box(guard, 'roof-longitudinal-rib', p.oilySteel, 1.7, 1.75, 32.6, x, 58.8, -8, 0.52);
    beam(guard, 'roof-rib-front-return', p.oilySteel, 1.7, 1.65, [x, 58.8, 7.1], [x, 56.4, 9], 0.42);
  }
  const dash = box(console, 'dashboard', p.black, 16.7, 5.5, 6.4, 0, 26, 14.5, 1.1);
  dash.rotation.x = 0.21;
  beam(console, 'steering-column', p.gunmetal, 1.95, 2, [0, 23, 11], [0, 33.5, 10.8]);
  const steering = group(console, 'steering-wheel', 0, 34.1, 10.7);
  steering.rotation.x = -1.06;
  mesh(steering, 'steering-wheel-rim', new TorusGeometry(0.0035, 0.00062, 10, 32), p.black, 0, 0, 0);
  cylinder(steering, 'steering-wheel-hub', p.gunmetal, 1.18, 0.95, 0, 0, 0, 'z', 12);
  for (const angle of [0, Math.PI * 2 / 3, Math.PI * 4 / 3]) {
    beam(steering, 'steering-wheel-spoke', p.black, 0.74, 0.75,
      [0, 0, 0], [Math.sin(angle) * 3.5, Math.cos(angle) * 3.5, 0], 0.21);
  }
  for (const x of [-4.2, 4.2]) {
    box(console, 'pedal', p.oilySteel, 2.8, 0.65, 2.1, x, 20.05, 8, 0.18).rotation.x = -0.35;
  }
}

/**
 * Neutral display pose, in metres. +Z front, +Y up, +X vehicle-left.
 * The axis of each wheel-roll node is local X. Steering and lift have no
 * simulated degree of freedom while their physical geometry is unverified.
 */
export function createForkliftModel() {
  const root = new Group();
  root.name = 'forklift-hj2025-1d';
  const palette = createPalette();
  const chassis = group(root, 'chassis');
  box(chassis, 'underside', palette.black, 17.7, 4.65, 66, 0, 4.7, -4, 0.82);
  box(chassis, 'front-axle-casing', palette.gunmetal, 19.2, 5.3, 12.6, 0, 8.7, 25, 0.94);
  box(chassis, 'rear-axle-casing', palette.gunmetal, 18.8, 4.2, 9.8, 0, 7.6, -30, 0.78);
  box(chassis, 'front-bulkhead', palette.black, 23.2, 8.1, 10.5, 0, 17.0, 28, 1.42);
  buildBody(root, palette);
  buildCab(root, palette);
  buildMast(root, palette);
  const front = group(chassis, 'front-axle', 0, 9.4, 25);
  const rear = group(chassis, 'rear-axle', 0, 7.7, -30);
  for (const [side, label] of [[-1, 'right'], [1, 'left']]) {
    buildWheel(front, `front-${label}-wheel`, palette, { side, x: 13.5, radius: 9.4, width: 8 });
    buildWheel(rear, `rear-${label}-wheel`, palette, { side, x: 13.65, radius: 7.7, width: 7 });
  }
  return root;
}
