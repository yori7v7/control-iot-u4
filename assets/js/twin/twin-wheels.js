import { BoxGeometry, LatheGeometry, TorusGeometry, Vector2 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cylinder, group, mesh } from './twin-geometry.js';

export function buildWheel(axle, name, palette, { side, x, radius, width }) {
  const wheel = group(axle, name, side * x);
  const roll = group(wheel, `${name}-roll`);
  const profile = [
    [0.62, -0.43], [0.82, -0.50], [0.94, -0.45], [0.986, -0.31],
    [0.986, 0.31], [0.94, 0.45], [0.82, 0.50], [0.62, 0.43], [0.62, -0.43],
  ].map(([r, w]) => new Vector2(r * radius / 1000, w * width / 1000));
  const tire = new LatheGeometry(profile, 40);
  tire.rotateZ(Math.PI / 2);
  mesh(roll, 'rubber-tire', tire, palette.rubber, 0, 0, 0);

  const blocks = [];
  for (let index = 0; index < 40; index += 1) {
    const angle = index * Math.PI / 20;
    const block = new BoxGeometry(width * 0.34 / 1000, radius * 0.024 / 1000, radius * 0.104 / 1000);
    block.rotateY(index % 2 ? -0.25 : 0.25);
    block.rotateX(angle);
    block.translate((index % 2 ? -1 : 1) * width * 0.17 / 1000,
      Math.cos(angle) * radius * 0.987 / 1000, Math.sin(angle) * radius * 0.987 / 1000);
    blocks.push(block);
  }
  mesh(roll, 'staggered-tread', mergeGeometries(blocks), palette.tread, 0, 0, 0);
  blocks.forEach(block => block.dispose());

  const face = side * width * 0.40;
  cylinder(roll, 'inset-rim', palette.rim, radius * 0.65, width * 0.88, 0, 0, 0, 'x');
  cylinder(roll, 'rim-recess', palette.oilySteel, radius * 0.55, 0.75, face, 0, 0, 'x');
  const ring = new TorusGeometry(radius * 0.61 / 1000, radius * 0.047 / 1000, 8, 32);
  ring.rotateY(Math.PI / 2);
  mesh(roll, 'polished-rim-lip', ring, palette.chrome, side * width * 0.444, 0, 0);
  cylinder(roll, 'hub', palette.rim, radius * 0.265, 1.05, side * width * 0.43, 0, 0, 'x');
  cylinder(roll, 'hub-dust-cap', palette.chrome, radius * 0.125, 0.44, side * (width * 0.42 + 0.35), 0, 0, 'x', 12);
  for (let index = 0; index < 6; index += 1) {
    const angle = index * Math.PI / 3;
    const y = Math.cos(angle) * radius * 0.40;
    const z = Math.sin(angle) * radius * 0.40;
    cylinder(roll, 'wheel-lug', palette.chrome, radius * 0.063, 0.37, side * width * 0.47, y, z, 'x', 6);
  }
}
