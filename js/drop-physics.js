/* ============================================================================
 * drop-physics.js — Analytical Rigid-Body Drop & Bounce Physics Engine
 * ----------------------------------------------------------------------------
 * - Zero dependencies, zero DOM/THREE globals, Node-import safe.
 * - Evaluates closed-form piecewise parabolic trajectories with restitution
 *   bounce decay, rigid-body impact micro-tilt settle, corner-pivot lift
 *   compensation, and exponential contact-shadow coupling.
 * - Eliminates Euler integration drift, floor penetration, shader-compile
 *   frame jumps, and end-of-bounce micro-jitter.
 * ========================================================================== */

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

/**
 * Computes a perspective-frustum-clearing starting Y offset so the entire
 * 3D device starts strictly above the top edge of the viewport on any aspect.
 */
export function computeOffscreenDropHeight({
  cameraY = 0,
  cameraDist = 10,
  fovDeg = 34,
  bottomExtent = 2.37,
  depthExtent = 0.4,
  margin = 0.65
} = {}) {
  const safeCamY = Number.isFinite(cameraY) ? cameraY : 0;
  const safeDist = Number.isFinite(cameraDist) && cameraDist > 0 ? cameraDist : 10;
  const safeFov = clamp(Number.isFinite(fovDeg) ? fovDeg : 34, 15, 90);
  const safeBottom = Math.max(0, Number.isFinite(bottomExtent) ? bottomExtent : 2.37);
  const safeDepth = Math.max(0, Number.isFinite(depthExtent) ? depthExtent : 0.4);
  const safeMargin = Math.max(0, Number.isFinite(margin) ? margin : 0.65);

  const tanHalfFov = Math.tan((safeFov * Math.PI) / 360);
  const yClear = safeCamY + (safeDist + safeDepth) * tanHalfFov + safeBottom;
  return clamp(yClear + safeMargin, 5.5, 18.0);
}

/**
 * Builds exact closed-form parabolic drop + bounce segments for a given height.
 */
function buildParabolicTrajectory({
  dropHeight,
  preDropRatio = 0.25,
  primaryDuration = 0.42,
  targetBounceHeight = 0.46,
  minRestitution = 0.21,
  maxRestitution = 0.28,
  maxBounces = 2,
  minApex = 0.015
}) {
  const hDrop = Math.max(0.5, Number.isFinite(dropHeight) ? dropHeight : 7.0);
  const beta = clamp(Number.isFinite(preDropRatio) ? preDropRatio : 0.25, 0, 2.0);
  const t1 = Math.max(0.12, Number.isFinite(primaryDuration) ? primaryDuration : 0.42);
  const targetBounce = Math.max(0.05, Number.isFinite(targetBounceHeight) ? targetBounceHeight : 0.46);

  // Solve gravity g and entry speed v0 so visible primary fall takes exactly t1
  const hVirt = hDrop * (1 + beta);
  const preRatio = beta > 0 ? Math.sqrt(beta / (1 + beta)) : 0;
  const tVirt = t1 / Math.max(0.1, 1 - preRatio);
  const g = (2 * hVirt) / (tVirt * tVirt);
  const tPre = tVirt - t1;
  const v0 = -g * tPre;

  // Impact speed at t = t1
  const vImpact0 = Math.abs(v0 - g * t1);

  // Calibrate coefficient of restitution e cleanly within realistic hardware bounds
  const idealE = Math.sqrt(targetBounce / hVirt);
  const restitution = clamp(idealE, minRestitution, maxRestitution);

  const segments = [
    {
      index: 0,
      tStart: 0,
      tEnd: t1,
      duration: t1,
      y0: hDrop,
      v0,
      g,
      apex: hDrop
    }
  ];

  let cursorTime = t1;
  let prevImpactSpeed = vImpact0;

  for (let b = 1; b <= maxBounces; b++) {
    const vUp = prevImpactSpeed * restitution;
    const apex = (vUp * vUp) / (2 * g);
    if (!Number.isFinite(apex) || apex < minApex) {
      break;
    }
    const duration = (2 * vUp) / g;
    segments.push({
      index: b,
      tStart: cursorTime,
      tEnd: cursorTime + duration,
      duration,
      y0: 0,
      v0: vUp,
      g,
      apex
    });
    cursorTime += duration;
    prevImpactSpeed = vUp;
  }

  return {
    dropHeight: hDrop,
    t1,
    totalDuration: cursorTime,
    restitution,
    gravity: g,
    segments
  };
}

/**
 * Creates a deterministic, jitter-free drop & bounce controller for a 3D player body.
 */
export function createDropBounceController({
  dropHeight = 7.0,
  preDropRatio = 0.25,
  primaryDuration = 0.42,
  targetBounceHeight = 0.46,
  minRestitution = 0.21,
  maxRestitution = 0.28,
  maxBounces = 2,
  minApex = 0.015,
  initialTiltX = -0.044,
  initialTiltZ = 0.03,
  halfWidth = 1.55,
  halfDepth = 0.4,
  shadowMaxSpread = 0.42,
  shadowHeightFalloff = 0.52,
  shadowSpreadRate = 0.45
} = {}) {
  let trajectory = buildParabolicTrajectory({
    dropHeight,
    preDropRatio,
    primaryDuration,
    targetBounceHeight,
    minRestitution,
    maxRestitution,
    maxBounces,
    minApex
  });

  let simTime = 0;
  let active = true;
  let currentState = null;

  const evaluateAtTime = (t) => {
    const total = trajectory.totalDuration;
    if (t >= total) {
      return {
        active: false,
        y: 0,
        yBase: 0,
        rotX: 0,
        rotZ: 0,
        shadowScale: 1,
        shadowOpacityFactor: 1,
        simTime: total,
        totalDuration: total
      };
    }

    const safeT = Math.max(0, t);
    const segs = trajectory.segments;
    let activeSeg = segs[segs.length - 1];
    for (let i = 0; i < segs.length; i++) {
      if (safeT <= segs[i].tEnd || i === segs.length - 1) {
        activeSeg = segs[i];
        break;
      }
    }

    let yBase = 0;
    const tau = clamp(safeT - activeSeg.tStart, 0, activeSeg.duration);
    if (activeSeg.index === 0) {
      yBase = Math.max(
        0,
        activeSeg.y0 + activeSeg.v0 * tau - 0.5 * activeSeg.g * tau * tau
      );
    } else {
      // Exact symmetric parabola guaranteed >= 0 at both endpoints
      yBase = Math.max(0, 0.5 * activeSeg.g * tau * (activeSeg.duration - tau));
    }

    // Rigid-body rotational profile: subtle release cant before t1, damped restoring oscillation after impact
    const t1 = trajectory.t1;
    let rotX = 0;
    let rotZ = 0;
    const impactFactor = 0.9;

    if (safeT <= t1) {
      const p = t1 > 0 ? clamp(safeT / t1, 0, 1) : 1;
      const airDrift = 1 - (1 - impactFactor) * p;
      rotX = initialTiltX * airDrift;
      rotZ = initialTiltZ * airDrift;
    } else {
      const settleSpan = Math.max(1e-4, total - t1);
      const s = clamp((safeT - t1) / settleSpan, 0, 1);
      // C0 at s=0 (1.0), C1-smooth exact zero at s=1 (cos(1.5*PI)=0 and 1-s^2=0)
      const angularEnv = Math.exp(-2.6 * s) * Math.cos(1.5 * Math.PI * s) * (1 - s * s);
      rotX = initialTiltX * impactFactor * angularEnv;
      rotZ = initialTiltZ * impactFactor * angularEnv;
    }

    // Corner-pivot compensation prevents tilted edge from sinking below virtual floor at impact
    const cornerLift =
      halfWidth * Math.abs(Math.sin(rotZ)) + halfDepth * Math.abs(Math.sin(rotX));
    const y = yBase + cornerLift;

    const shadowScale = 1 + shadowMaxSpread * (1 - Math.exp(-shadowSpreadRate * y));
    const shadowOpacityFactor = Math.exp(-shadowHeightFalloff * y);

    return {
      active: true,
      y,
      yBase,
      rotX,
      rotZ,
      shadowScale,
      shadowOpacityFactor,
      simTime: safeT,
      totalDuration: total
    };
  };

  currentState = evaluateAtTime(0);

  return {
    getTrajectory: () => ({
      ...trajectory,
      segments: trajectory.segments.map((s) => ({ ...s }))
    }),
    isAtStart: () => active && simTime === 0,
    recalibrateHeight(nextDropHeight) {
      if (!active || simTime > 0) return currentState;
      trajectory = buildParabolicTrajectory({
        dropHeight: nextDropHeight,
        preDropRatio,
        primaryDuration,
        targetBounceHeight,
        minRestitution,
        maxRestitution,
        maxBounces,
        minApex
      });
      currentState = evaluateAtTime(0);
      return currentState;
    },
    step(dt = 0, reducedMotion = false) {
      if (reducedMotion) {
        return this.settle();
      }
      if (!active) {
        return currentState;
      }
      const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
      simTime = Math.min(trajectory.totalDuration, simTime + safeDt);
      currentState = evaluateAtTime(simTime);
      active = currentState.active;
      return currentState;
    },
    settle() {
      simTime = trajectory.totalDuration;
      active = false;
      currentState = evaluateAtTime(simTime);
      return currentState;
    },
    getState: () => ({ ...currentState })
  };
}
