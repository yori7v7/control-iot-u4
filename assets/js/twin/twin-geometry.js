import {
  CylinderGeometry, ExtrudeGeometry, Group, Mesh, Shape, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const meters = millimeters => millimeters / 1000;

export function group(parent, name, x = 0, y = 0, z = 0) {
  const node = new Group();
  node.name = name;
  node.position.set(meters(x), meters(y), meters(z));
  parent.add(node);
  return node;
}

export function mesh(parent, name, geometry, material, x, y, z) {
  const part = new Mesh(geometry, material);
  part.name = name;
  part.position.set(meters(x), meters(y), meters(z));
  part.castShadow = true;
  part.receiveShadow = true;
  parent.add(part);
  return part;
}

export function box(parent, name, material, width, height, depth, x, y, z, radius = 0.45) {
  const geometry = new RoundedBoxGeometry(meters(width), meters(height), meters(depth), 1, meters(radius));
  return mesh(parent, name, geometry, material, x, y, z);
}

export function cylinder(parent, name, material, radius, length, x, y, z, axis = 'y', segments = 24) {
  const geometry = new CylinderGeometry(meters(radius), meters(radius), meters(length), segments);
  if (axis === 'x') geometry.rotateZ(Math.PI / 2);
  if (axis === 'z') geometry.rotateX(Math.PI / 2);
  return mesh(parent, name, geometry, material, x, y, z);
}

export function beam(parent, name, material, width, depth, from, to, radius = 0.35) {
  const start = new Vector3(...from);
  const end = new Vector3(...to);
  const center = start.clone().lerp(end, 0.5);
  const part = box(parent, name, material, width, start.distanceTo(end), depth, ...center, radius);
  part.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), end.sub(start).normalize());
  return part;
}

// Source profiles use Z (front) and Y (up), with a symmetric thickness on X.
export function sideProfile(parent, name, material, outline, thickness, x = 0, bevel = 0.55) {
  const shape = new Shape();
  for (const [method, ...points] of outline) shape[method](...points.map(meters));
  shape.closePath();
  const geometry = new ExtrudeGeometry(shape, {
    depth: meters(thickness - 2 * bevel), bevelEnabled: true, bevelSegments: 2,
    bevelThickness: meters(bevel), bevelSize: meters(bevel), curveSegments: 14,
  });
  geometry.translate(0, 0, meters(bevel - thickness / 2));
  geometry.rotateY(-Math.PI / 2);
  geometry.computeBoundingBox();
  return mesh(parent, name, geometry, material, x, 0, 0);
}
