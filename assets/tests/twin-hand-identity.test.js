import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Calibration } from '../js/modalities/source/gestures/calibration.js';
import { CommandController } from '../js/modalities/source/gestures/command-controller.js';
import { analyzeHands } from '../js/modalities/source/gestures/gesture-engine.js';
import { HandIdentity } from '../js/modalities/source/gestures/hand-identity.js';
import { FIST, INDEX, hand } from './twin-gesture-fixture.js';

const aspect = 16 / 9;
const opposite = { Left: 'Right', Right: 'Left' };
const sides = frame => frame.detections.map(detection => detection.side);
const atX = (hand, x) => ({ ...hand, landmarks: hand.landmarks.map(point => ({
  ...point, x: point.x - hand.landmarks[0].x + x,
})) });
const mirrored = hand => ({ ...hand, label: opposite[hand.label],
  landmarks: hand.landmarks.map(point => ({ ...point, x: 1 - point.x })) });

test('las cuatro poses validan un lado fijo en tres calibraciones sin sobrescribir la anatomía', () => {
  const tracker = new HandIdentity();
  const calibration = new Calibration();
  const right = hand('Right', FIST), left = hand('Left', FIST);
  let now = 0;
  let sourceMirrored = false;
  const resolve = hands => tracker.resolve(sourceMirrored ? hands.map(mirrored) : hands, now);
  const run = detection => {
    for (let i = 0; i < 11; i++) {
      now += 40;
      calibration.update(resolve([detection]), aspect, now);
    }
  };
  const stages = [[right, left], [left, right],
    [hand('Right', INDEX), hand('Left', INDEX)],
    [hand('Right', INDEX, { direction: 90 }), hand('Left', INDEX, { direction: 90 })]];
  assert.deepEqual(sides(resolve([left, right])), ['Left', 'Right']);
  for (let pass = 0; pass < 3; pass++) {
    if (pass === 2) {
      sourceMirrored = true;
      tracker.reset(sourceMirrored);
    }
    calibration.reset({ sourceMirrored });
    for (const [step, [expected, unexpected]] of stages.entries()) {
      run(unexpected);
      assert.equal(calibration.status.step, step);
      assert.equal(calibration.status.condition, 'wrong-hand');
      assert.equal(calibration.status.validSamples, 0);
      run(expected);
      assert.equal(calibration.status.step, step + 1);
    }
    assert.equal(calibration.result.angleOffset, 0);
    assert.deepEqual(Object.keys(calibration.result).sort(), ['angleOffset', 'axisSign', 'palms', 'references']);
    assert.equal(calibration.result.references.rawRight, sourceMirrored ? 90 : 270);
    now += 40;
    assert.deepEqual(sides(resolve([right, left])), ['Right', 'Left']);
  }
});

test('el orden y el cruce respetan las manos, un intercambio en seguimiento se bloquea, incluso con una mano ausente', () => {
  const identity = new HandIdentity();
  const left = hand('Left', FIST), right = hand('Right', FIST);
  assert.deepEqual(sides(identity.resolve([left, right], 0)), ['Left', 'Right']);
  assert.deepEqual(sides(identity.resolve([right, left], 30)), ['Right', 'Left']);
  const swapped = [{ ...left, label: 'Right' }, { ...right, label: 'Left' }];
  for (let at = 60; at < 460; at += 40) {
    assert.deepEqual(sides(identity.resolve(swapped, at)), [null, null]);
  }
  assert.deepEqual(sides(identity.resolve([swapped[0]], 470)), [null]);
  assert.deepEqual(sides(identity.resolve([left], 510)), ['Left']);
  assert.deepEqual(sides(identity.resolve([right, left], 550)), ['Right', 'Left']);
  for (const [index, x] of [.38, .46, .53, .60, .68].entries()) {
    assert.deepEqual(sides(identity.resolve([atX(right, 1 - x), atX(left, x)], 590 + index * 40)), ['Right', 'Left']);
  }
  assert.deepEqual(sides(identity.resolve([{ ...left, score: .4 }, atX(right, .32)], 900)), [null, 'Right']);
  assert.deepEqual(sides(identity.resolve([left, { ...right, label: 'Left' }], 950)), [null, null]);
  assert.deepEqual(sides(identity.resolve([left], 1200)), ['Left']);
  assert.deepEqual(sides(identity.resolve([atX(left, .68), atX(right, .31)], 1240)), ['Left', 'Right']);
  identity.reset();
  assert.deepEqual(sides(identity.resolve([atX(left, .68), atX(right, .31)], 0)), ['Left', 'Right']);
});

test('el canal de órdenes acepta el índice derecho y los auxiliares izquierdos en ambas configuraciones de cámara', () => {
  for (const isMirrored of [false, true]) {
    function commandsFor(hands) {
      const identity = new HandIdentity();
      identity.reset(isMirrored);
      const calibration = { axisSign: isMirrored ? 1 : -1, angleOffset: 0 };
      const commands = [];
      const controller = new CommandController({ onNotice: ({ code }) => commands.push(code) });
      const input = isMirrored ? hands.map(mirrored) : hands;
      controller.start();
      for (let now = 0; now <= 450; now += 40) {
        const frame = identity.resolve(input, now);
        controller.update(analyzeHands(frame, { aspect, calibration }), now, {
          frame: { sampledAt: now, completedAt: now },
        });
      }
      return commands;
    }
    const left = hand('Left', FIST), right = hand('Right', FIST);
    assert.deepEqual(commandsFor([left, hand('Right', INDEX, { direction: 90 })]), [8]);
    assert.deepEqual(commandsFor([hand('Left', INDEX, { direction: 90 }), right]), []);
    for (const [pose, code] of [['EEFFF', 16], ['FEEFF', 32], ['EEEEE', 64], ['FFEEE', 128]]) {
      assert.deepEqual(commandsFor([right, hand('Left', pose)]), [code]);
      assert.deepEqual(commandsFor([left, hand('Right', pose)]), []);
    }
    assert.deepEqual(commandsFor([left, right]), [0]);
    assert.deepEqual(commandsFor([left, { ...hand('Right', INDEX), score: .4 }]), []);
  }
});

test('las ocho direcciones toleran variación angular y usan la referencia horizontal calibrada', () => {
  const expected = [1, 9, 8, 10, 2, 6, 4, 5];
  for (const cameraAspect of [9 / 16, 16 / 9]) for (const flip of [false, true]) {
    const axisSign = flip ? 1 : -1;
    const calibration = { axisSign, angleOffset: -8, references: { rawRight: (94 * axisSign + 360) % 360 } };
    const read = (rotate, previous) => analyzeHands({
      detections: [
        { side: 'Left', hand: hand('Left', FIST, { aspect: cameraAspect, flip, scale: .12 }) },
        { side: 'Right', hand: hand('Right', INDEX, { aspect: cameraAspect, flip, rotate, scale: .12 }) },
      ],
    }, { aspect: cameraAspect, calibration, previous });
    for (const [index, code] of expected.entries()) {
      const correction = [0, 6, 12, 6][index % 4];
      for (const noise of [-9, 0, 9]) {
        const result = read(45 * index - 8 + correction + noise);
        assert.equal(result.code, code, `Dirección ${index} con variación ${noise}`);
      }
    }
    assert.equal(read(247).kind, 'ambiguous');
    assert.equal(read(247, 6).code, 6);
    assert.equal(read(247, 2).code, null);
  }
});
