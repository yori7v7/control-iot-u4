import assert from 'node:assert/strict';
import { test } from 'node:test';
import { videoProjection, inconsistentHandTracks } from '../js/modalities/hand-overlay.js';

test('el espejo invierte X una vez y conserva la proyección contain con otro aspecto', () => {
  assert.deepEqual(videoProjection(500, 300, 640, 480, false)({ x: .2, y: .25 }), [130, 75]);
  assert.deepEqual(videoProjection(500, 300, 640, 480, true)({ x: .2, y: .25 }), [370, 75]);
  assert.deepEqual(videoProjection(300, 500, 1280, 720, false)({ x: .5, y: .5 }), [150, 250]);
});

test('el cruce no depende del lado de pantalla y un salto incompatible invalida la continuidad', () => {
  const hands = (left, right) => ({ Left: { hand: { landmarks: [{ x: left, y: .5 }] } },
    Right: { hand: { landmarks: [{ x: right, y: .5 }] } } });
  assert.equal(inconsistentHandTracks(hands(.3, .7), hands(.36, .64)), false);
  assert.equal(inconsistentHandTracks(hands(.48, .52), hands(.52, .48)), false);
  assert.equal(inconsistentHandTracks(hands(.55, .45), hands(.61, .39)), false);
  assert.equal(inconsistentHandTracks(hands(.3, .7), hands(.69, .31)), true);
  assert.equal(inconsistentHandTracks(hands(.3, .7), {}), false);
});
