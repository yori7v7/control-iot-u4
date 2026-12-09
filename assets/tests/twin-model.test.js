import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Raycaster, Vector3 } from 'three';
import { createForkliftModel, MODEL_DIMENSIONS } from '../js/twin/twin-model.js';

const near = (actual, expected, tolerance = 0.00005) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `Esperado ${expected}, obtenido ${actual}`);
};
const bounds = object => {
  object.updateWorldMatrix(true, true);
  return new Box3().setFromObject(object, true);
};

test('escala en metros, orientación, apoyos y componentes visibles', () => {
  const model = createForkliftModel();
  const { min, max } = bounds(model);
  near(max.z - min.z, MODEL_DIMENSIONS.length);
  near(max.x - min.x, MODEL_DIMENSIONS.width);
  near(max.y - min.y, MODEL_DIMENSIONS.height);
  near(min.y, 0);
  assert.ok(max.z > bounds(model.getObjectByName('mast')).min.z);
  assert.ok(bounds(model.getObjectByName('rear-counterweight')).max.z < 0);
  assert.ok(bounds(model.getObjectByName('overhead-guard')).min.y > 0);

  let meshes = 0;
  model.traverse(part => {
    if (!part.isMesh) return;
    meshes += 1;
    assert.ok(part.material.isMeshStandardMaterial, part.name);
    const positions = part.geometry.getAttribute('position').array;
    assert.ok(positions.every(Number.isFinite), part.name);
  });
  assert.ok(meshes >= 100);
});

test('jerarquía mecánica, cabina abierta y conjunto de carga en pose neutra', () => {
  const model = createForkliftModel();
  const find = name => model.getObjectByName(name);
  for (const [part, parent] of [
    ['bodywork', model.name], ['chassis', model.name], ['cab', model.name], ['mast', model.name],
    ['rear-counterweight', 'bodywork'], ['seat', 'cab'], ['overhead-guard', 'cab'],
    ['steering-console', 'cab'], ['mast-fixed-rails', 'mast'], ['mast-inner-rails', 'mast'],
    ['fork-carriage', 'mast'], ['load-backrest', 'fork-carriage'], ['forks', 'fork-carriage'],
    ['fork-left', 'forks'], ['fork-right', 'forks'], ['front-axle', 'chassis'], ['rear-axle', 'chassis'],
  ]) assert.equal(find(part)?.parent.name, parent, part);
  const forks = bounds(find('forks'));
  assert.ok(forks.min.y > 0.0035);
  near(forks.max.z, 0.082);
  assert.ok(bounds(find('fork-right')).max.x < bounds(find('fork-left')).min.x);
  const ray = new Raycaster(new Vector3(0.025, 0.044, -0.004), new Vector3(-1, 0, 0), 0, 0.05);
  assert.deepEqual(ray.intersectObject(find('cab'), true), []);
});

test('cuatro centros de rueda coinciden con los ejes y giran de forma independiente sobre X', () => {
  const model = createForkliftModel();
  model.updateMatrixWorld(true);
  for (const [axle, y, z, x] of [['front', 0.0094, 0.025, 0.0135], ['rear', 0.0077, -0.030, 0.01365]]) {
    for (const [side, sign] of [['left', 1], ['right', -1]]) {
      const wheel = model.getObjectByName(`${axle}-${side}-wheel`);
      const roll = model.getObjectByName(`${wheel.name}-roll`);
      assert.equal(wheel.parent.name, `${axle}-axle`);
      assert.equal(roll.parent, wheel);
      assert.deepEqual(roll.position.toArray(), [0, 0, 0]);
      const center = roll.getWorldPosition(new Vector3());
      center.toArray().forEach((coordinate, index) => near(coordinate, [sign * x, y, z][index]));
      near(bounds(roll).min.y, 0);

      const marker = new Vector3(0, y, 0);
      const before = roll.localToWorld(marker.clone());
      roll.rotation.x = Math.PI / 2;
      const after = roll.localToWorld(marker.clone());
      near(after.x, before.x);
      near(after.y, center.y);
      near(after.z, center.z + y);
      assert.ok(roll.getWorldPosition(new Vector3()).equals(center));
      assert.equal(wheel.parent.children.find(node => node !== wheel).children[0].rotation.x, 0);
      roll.rotation.x = 0;
    }
  }
});

test('el volumen de las ruedas cabe en los pasos laterales', () => {
  const model = createForkliftModel();
  model.updateMatrixWorld(true);
  const sidePanels = model.getObjectByName('bodywork').children
    .filter(part => part.name === 'molded-side-and-wheel-arches');
  assert.equal(sidePanels.length, 2);
  for (const [centerY, centerZ] of [[0.0094, 0.025], [0.0077, -0.030]]) {
    for (const side of [-1, 1]) {
      const ray = new Raycaster(new Vector3(), new Vector3(-side, 0, 0), 0, 0.009);
      for (let i = 0; i < 24; i += 1) {
        const angle = i * Math.PI / 12;
        ray.ray.origin.set(side * 0.018, centerY + Math.cos(angle) * centerY * 0.95,
          centerZ + Math.sin(angle) * centerY * 0.95);
        assert.equal(ray.intersectObjects(sidePanels, false).length, 0, `Eje Z=${centerZ}, ángulo=${angle}`);
      }
    }
  }
});
