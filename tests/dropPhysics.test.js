import test from 'node:test';
import assert from 'node:assert';
import { createDropBounceController, computeOffscreenDropHeight } from '../js/drop-physics.js';

test('computeOffscreenDropHeight clears viewport across desktop, portrait mobile, and landscape viewports', () => {
  // Desktop 1366x768 (Black & Retro)
  const blackDesktop = computeOffscreenDropHeight({
    cameraY: 0.04,
    cameraDist: 10.08,
    fovDeg: 32,
    bottomExtent: 2.37,
    depthExtent: 0.4,
    margin: 0.65
  });
  const retroDesktop = computeOffscreenDropHeight({
    cameraY: 1.09,
    cameraDist: 8.85,
    fovDeg: 34,
    bottomExtent: 2.08,
    depthExtent: 1.72,
    margin: 0.65
  });

  // Portrait Mobile 390x844
  const blackMobile = computeOffscreenDropHeight({
    cameraY: 0.04,
    cameraDist: 15.48,
    fovDeg: 32,
    bottomExtent: 2.37,
    depthExtent: 0.4,
    margin: 0.65
  });
  const retroMobile = computeOffscreenDropHeight({
    cameraY: 1.64,
    cameraDist: 13.0,
    fovDeg: 48,
    bottomExtent: 2.08,
    depthExtent: 1.72,
    margin: 0.65
  });

  assert.ok(blackDesktop > 5.5 && blackDesktop < 7.0);
  assert.ok(retroDesktop > 6.5 && retroDesktop < 8.5);
  assert.ok(blackMobile > blackDesktop);
  assert.ok(retroMobile > retroDesktop);

  // Verify the lowest back edge sits strictly above top frustum ray at t = 0
  const retroTan = Math.tan((48 * Math.PI) / 360);
  const topFrustumY = 1.64 + (13.0 + 1.72) * retroTan;
  assert.ok(retroMobile - 2.08 > topFrustumY, 'Lowest device edge must start strictly above viewport top');
});

test('createDropBounceController produces C0 continuous fall, decaying bounces, zero penetration, and clean settle', () => {
  const ctrl = createDropBounceController({
    dropHeight: 7.2,
    primaryDuration: 0.42,
    targetBounceHeight: 0.46,
    initialTiltX: -0.046,
    initialTiltZ: 0.032,
    halfWidth: 1.55,
    halfDepth: 0.42
  });

  const traj = ctrl.getTrajectory();
  assert.strictEqual(traj.segments.length, 3, 'Should produce primary fall plus 2 decaying bounces');
  assert.ok(traj.segments[1].apex > 0.35 && traj.segments[1].apex < 0.65, `First bounce apex expected ~0.46, got ${traj.segments[1].apex}`);
  assert.ok(traj.segments[2].apex < traj.segments[1].apex * 0.15, 'Second bounce must be much smaller than first bounce');

  const init = ctrl.getState();
  assert.strictEqual(ctrl.isAtStart(), true);
  assert.strictEqual(init.active, true);
  assert.ok(init.y >= 7.2);
  assert.ok(init.shadowOpacityFactor < 0.05);
  assert.ok(init.shadowScale > 1.35);

  // dt = 0 keeps frame 0 cleanly at start (shader-compile warm-up guard)
  const afterZero = ctrl.step(0, false);
  assert.strictEqual(afterZero.simTime, 0);
  assert.strictEqual(ctrl.isAtStart(), true);

  // Step through entire animation at 60Hz and check continuity, non-negativity, and shadow peaking
  let maxStepJump = 0;
  let prevY = afterZero.y;
  let maxImpactShadow = 0;
  let sawBounceLift = false;
  let minYDuringDrop = Infinity;

  for (let i = 0; i < 120; i++) {
    const st = ctrl.step(1 / 60, false);
    assert.ok(st.y >= 0, `Position y must never penetrate floor, got ${st.y}`);
    assert.ok(st.yBase >= 0);
    maxStepJump = Math.max(maxStepJump, Math.abs(st.y - prevY));
    prevY = st.y;
    minYDuringDrop = Math.min(minYDuringDrop, st.yBase);
    if (st.simTime > traj.t1 && st.simTime < traj.segments[1].tEnd && st.yBase > 0.2) {
      sawBounceLift = true;
    }
    if (!st.active) {
      maxImpactShadow = Math.max(maxImpactShadow, st.shadowOpacityFactor);
      break;
    }
    maxImpactShadow = Math.max(maxImpactShadow, st.shadowOpacityFactor);
  }

  assert.strictEqual(sawBounceLift, true, 'Must visibly rebound upward after touching bottom');
  assert.strictEqual(minYDuringDrop, 0);
  assert.ok(maxStepJump < 0.5, `Trajectory step jump too large (${maxStepJump})`);
  assert.ok(maxImpactShadow > 0.9, 'Contact shadow must sharpen near 1.0 on impact');

  const settled = ctrl.getState();
  assert.strictEqual(settled.active, false);
  assert.strictEqual(settled.y, 0);
  assert.strictEqual(settled.yBase, 0);
  assert.strictEqual(settled.rotX, 0);
  assert.strictEqual(settled.rotZ, 0);
  assert.strictEqual(settled.shadowScale, 1);
  assert.strictEqual(settled.shadowOpacityFactor, 1);

  // Repeated steps after settle remain strictly locked at zero (zero micro-jitter)
  const postSettle = ctrl.step(1 / 60, false);
  assert.strictEqual(postSettle.active, false);
  assert.strictEqual(postSettle.y, 0);
  assert.strictEqual(postSettle.rotX, 0);
  assert.strictEqual(postSettle.rotZ, 0);
});

test('createDropBounceController is frame-rate invariant across 30fps, 60fps, and 120fps and honors reducedMotion', () => {
  const sampleAtHalfSecond = (fps) => {
    const ctrl = createDropBounceController({ dropHeight: 6.5, primaryDuration: 0.42, targetBounceHeight: 0.48 });
    const dt = 1 / fps;
    const steps = Math.round(0.55 * fps);
    let st;
    for (let i = 0; i < steps; i++) {
      st = ctrl.step(dt, false);
    }
    return st;
  };

  const s30 = sampleAtHalfSecond(30);
  const s60 = sampleAtHalfSecond(60);
  const s120 = sampleAtHalfSecond(120);

  assert.ok(Math.abs(s30.y - s60.y) < 0.04, `30fps (${s30.y}) and 60fps (${s60.y}) must match closely`);
  assert.ok(Math.abs(s60.y - s120.y) < 0.01, `60fps (${s60.y}) and 120fps (${s120.y}) must match closely`);

  // recalibrateHeight updates pre-start trajectory cleanly
  const ctrl = createDropBounceController({ dropHeight: 6.0 });
  const recalibrated = ctrl.recalibrateHeight(9.5);
  assert.ok(recalibrated.y >= 9.5);

  // reducedMotion immediately settles to rest
  const settled = ctrl.step(1 / 60, true);
  assert.strictEqual(settled.active, false);
  assert.strictEqual(settled.y, 0);
  assert.strictEqual(settled.rotX, 0);
  assert.strictEqual(settled.rotZ, 0);
  assert.strictEqual(settled.shadowScale, 1);
  assert.strictEqual(settled.shadowOpacityFactor, 1);
});
