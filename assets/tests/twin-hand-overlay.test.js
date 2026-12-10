import assert from 'node:assert/strict';
import { test } from 'node:test';
import { videoProjection } from '../js/modalities/hand-overlay.js';

test('el espejo invierte X una vez y conserva la proyección contain con otro aspecto', () => {
  assert.deepEqual(videoProjection(500, 300, 640, 480, false)({ x: .2, y: .25 }), [130, 75]);
  assert.deepEqual(videoProjection(500, 300, 640, 480, true)({ x: .2, y: .25 }), [370, 75]);
  assert.deepEqual(videoProjection(300, 500, 1280, 720, false)({ x: .5, y: .5 }), [150, 250]);
});
