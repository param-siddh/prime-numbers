import * as THREE from 'three';

export interface ExplorerTelemetry {
  region: string;
  scaleText: string;
  zoomText: string;
  radiusFromCenter: number;
}

interface FlightAnim {
  startTime: number;
  duration: number;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromRadius: number;
  toRadius: number;
  fromPhi: number;
  toPhi: number;
  fromTheta: number;
  toTheta: number;
  arcLift: number;
}

export const HORIZON_RADIUS = 585;
export const HORIZON_PHI = 0.25;
export const MIN_ZOOM_RADIUS = 2.4;
export const MAX_ZOOM_RADIUS = 960;

/**
 * Open-world 3D Prime Spiral Explorer Camera:
 * - Starts directly on the full Infinite Horizon spiral overhead view
 * - Mouse wheel zooms directly into whichever point on the spiral your cursor points at
 * - Left-drag orbits freely into 3D perspective; Right-drag / Shift+drag / WASD pans across any arm
 * - Double-click dives into any spot on the spiral
 * - `flyTo()` performs a smooth, cinematic arcing zoom-in straight to any searched prime!
 */
export class CameraRig {
  public readonly target = new THREE.Vector3(0, 0, 0);
  public readonly targetGoal = new THREE.Vector3(0, 0, 0);

  public radius = HORIZON_RADIUS;
  public radiusGoal = HORIZON_RADIUS;

  public theta = 0.0;
  public thetaGoal = 0.0;

  public phi = HORIZON_PHI;
  public phiGoal = HORIZON_PHI;

  private flight: FlightAnim | null = null;
  private elapsed = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly spiralPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly hitPoint = new THREE.Vector3();
  private readonly spherical = new THREE.Spherical();
  private readonly tmpOffset = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  public cancelFlight(): void {
    this.flight = null;
  }

  public isFlying(): boolean {
    return this.flight !== null;
  }

  /**
   * Intersects screen NDC coords ([-1..1]) with the horizontal spiral plane at current target.y.
   */
  public raycastSpiralPlane(ndcX: number, ndcY: number, camera: THREE.PerspectiveCamera, out: THREE.Vector3): boolean {
    this.spiralPlane.constant = -this.targetGoal.y;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const hit = this.raycaster.ray.intersectPlane(this.spiralPlane, out);
    if (!hit) return false;
    // Clamp wildly grazing horizon intersections to a sane radius
    const r = Math.hypot(out.x, out.z);
    if (r > 760) {
      out.x = (out.x / r) * 760;
      out.z = (out.z / r) * 760;
    }
    return true;
  }

  /**
   * Cursor-targeted logarithmic zoom — lets the user dive smoothly into ANY spot on the spiral.
   */
  public zoomAtCursor(ndcX: number, ndcY: number, deltaY: number, camera: THREE.PerspectiveCamera): void {
    this.cancelFlight();
    const clampedDelta = THREE.MathUtils.clamp(deltaY, -180, 180);
    const zoomFactor = Math.exp(clampedDelta * 0.00145);
    const oldRadius = this.radiusGoal;
    const newRadius = THREE.MathUtils.clamp(oldRadius * zoomFactor, MIN_ZOOM_RADIUS, MAX_ZOOM_RADIUS);
    this.radiusGoal = newRadius;

    // When zooming IN, pull the focal point smoothly toward the exact point on the spiral under the cursor
    if (clampedDelta < 0 && this.raycastSpiralPlane(ndcX, ndcY, camera, this.hitPoint)) {
      const pull = THREE.MathUtils.clamp(1.0 - newRadius / oldRadius, 0.04, 0.42);
      this.targetGoal.lerp(this.hitPoint, pull);
      // Gradually relax y toward spiral plane when exploring freely
      this.targetGoal.y *= 0.92;

      // Gently introduce 3D perspective tilt as user dives close to primes if they were straight overhead
      if (newRadius < 55 && this.phiGoal < 0.72) {
        const tiltBoost = (1 - newRadius / 55) * 0.08;
        this.phiGoal = Math.min(0.88, this.phiGoal + tiltBoost);
      }
    } else if (clampedDelta > 0) {
      // As user zooms far back out toward Infinite Horizon, gently drift back toward centered panoramic framing
      if (newRadius > 320) {
        const homePull = THREE.MathUtils.clamp((newRadius - 320) / 360, 0, 1) * 0.14;
        this.targetGoal.lerp(new THREE.Vector3(0, 0, 0), homePull);
        this.phiGoal = THREE.MathUtils.lerp(this.phiGoal, HORIZON_PHI, homePull * 0.8);
      }
    }
  }

  /**
   * Center-based zoom (for pinch gestures, +/- buttons, or keyboard).
   */
  public zoomByFactor(factor: number): void {
    this.cancelFlight();
    this.radiusGoal = THREE.MathUtils.clamp(this.radiusGoal * factor, MIN_ZOOM_RADIUS, MAX_ZOOM_RADIUS);
  }

  /**
   * Smooth 3D orbit around current focal target.
   */
  public orbit(deltaYaw: number, deltaPitch: number): void {
    this.cancelFlight();
    this.thetaGoal += deltaYaw;
    this.phiGoal = THREE.MathUtils.clamp(this.phiGoal + deltaPitch, 0.06, 1.48);
  }

  /**
   * Pan freely across the XZ spiral plane, automatically scaled by current zoom altitude.
   */
  public panByScreenDelta(dxPx: number, dyPx: number, viewportHeight: number, camera: THREE.PerspectiveCamera): void {
    this.cancelFlight();
    // Forward direction projected onto XZ plane
    camera.getWorldDirection(this.tmpForward);
    this.tmpForward.y = 0;
    if (this.tmpForward.lengthSq() < 1e-5) {
      this.tmpForward.set(-Math.sin(this.theta), 0, -Math.cos(this.theta));
    }
    this.tmpForward.normalize();
    this.tmpRight.crossVectors(this.tmpForward, this.upVec).normalize();

    const worldPerPx = (this.radiusGoal * 1.15) / Math.max(300, viewportHeight);
    this.targetGoal.addScaledVector(this.tmpRight, -dxPx * worldPerPx);
    this.targetGoal.addScaledVector(this.tmpForward, dyPx * worldPerPx);

    // Keep target within outer spiral boundary
    const r = Math.hypot(this.targetGoal.x, this.targetGoal.z);
    if (r > 760) {
      this.targetGoal.x = (this.targetGoal.x / r) * 760;
      this.targetGoal.z = (this.targetGoal.z / r) * 760;
    }
  }

  /**
   * Double-click dive into any point on the spiral.
   */
  public diveToCursor(ndcX: number, ndcY: number, camera: THREE.PerspectiveCamera): void {
    if (!this.raycastSpiralPlane(ndcX, ndcY, camera, this.hitPoint)) return;
    const nextRadius = Math.max(7.5, this.radiusGoal * 0.28);
    const nextPhi = nextRadius < 45 ? Math.max(this.phiGoal, 0.78) : Math.max(this.phiGoal, 0.45);
    this.flyTo(this.hitPoint, nextRadius, nextPhi, undefined, 0.95);
  }

  /**
   * Smooth cinematic flight straight to any prime node, milestone sculpture, or coordinate!
   */
  public flyTo(
    destTarget: THREE.Vector3,
    destRadius: number,
    destPhi = 0.92,
    destTheta?: number,
    duration = 1.45
  ): void {
    // Choose a flattering camera azimuth facing outward from the spiral center if not specified
    let targetTheta = destTheta;
    if (targetTheta === undefined) {
      const radialLen = Math.hypot(destTarget.x, destTarget.z);
      if (radialLen > 2.0) {
        targetTheta = Math.atan2(destTarget.x, destTarget.z) + 0.32;
      } else {
        targetTheta = this.theta;
      }
    }

    // Shortest angular path for theta
    const deltaTheta = Math.atan2(Math.sin(targetTheta - this.theta), Math.cos(targetTheta - this.theta));
    const finalTheta = this.theta + deltaTheta;

    const travelDist = this.target.distanceTo(destTarget);
    const arcLift = Math.min(180, travelDist * 0.35);

    this.flight = {
      startTime: this.elapsed,
      duration,
      fromTarget: this.target.clone(),
      toTarget: destTarget.clone(),
      fromRadius: this.radius,
      toRadius: THREE.MathUtils.clamp(destRadius, MIN_ZOOM_RADIUS, MAX_ZOOM_RADIUS),
      fromPhi: this.phi,
      toPhi: THREE.MathUtils.clamp(destPhi, 0.08, 1.45),
      fromTheta: this.theta,
      toTheta: finalTheta,
      arcLift
    };
  }

  /**
   * Applies a direct Cartesian 3D camera pose during cinematic spline Travel and keeps
   * spherical orbit goals perfectly synchronized so stopping Travel at any instant has zero jump.
   */
  public applyDirectPose(camera: THREE.PerspectiveCamera, camPos: THREE.Vector3, lookAt: THREE.Vector3): void {
    this.flight = null;
    camera.position.copy(camPos);
    camera.lookAt(lookAt);

    this.target.copy(lookAt);
    this.targetGoal.copy(lookAt);
    this.tmpOffset.copy(camPos).sub(lookAt);
    this.spherical.setFromVector3(this.tmpOffset);
    this.radius = this.radiusGoal = THREE.MathUtils.clamp(this.spherical.radius, MIN_ZOOM_RADIUS, MAX_ZOOM_RADIUS);
    this.phi = this.phiGoal = THREE.MathUtils.clamp(this.spherical.phi, 0.06, 1.48);
    this.theta = this.thetaGoal = this.spherical.theta;
  }

  /**
   * Smoothly returns to the opening Infinite Horizon overhead spiral view.
   */
  public resetToInfiniteHorizon(): void {
    this.flyTo(new THREE.Vector3(0, 0, 0), HORIZON_RADIUS, HORIZON_PHI, 0.0, 1.35);
  }

  public update(camera: THREE.PerspectiveCamera, dt: number): void {
    const safeDt = Math.min(dt, 0.05);
    this.elapsed += safeDt;

    if (this.flight) {
      const rawU = (this.elapsed - this.flight.startTime) / this.flight.duration;
      const u = THREE.MathUtils.clamp(rawU, 0, 1);
      // Cubic ease-in-out for silky cinema dive
      const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;

      this.target.lerpVectors(this.flight.fromTarget, this.flight.toTarget, e);
      // Logarithmic radius interpolation feels dramatically smoother across 100x zoom ratios!
      const logFrom = Math.log(Math.max(1, this.flight.fromRadius));
      const logTo = Math.log(Math.max(1, this.flight.toRadius));
      const baseRadius = Math.exp(logFrom + (logTo - logFrom) * e);
      this.radius = baseRadius + Math.sin(u * Math.PI) * this.flight.arcLift;

      this.phi = this.flight.fromPhi + (this.flight.toPhi - this.flight.fromPhi) * e;
      this.theta = this.flight.fromTheta + (this.flight.toTheta - this.flight.fromTheta) * e;

      // Sync goals so interrupting mid-flight never snaps
      this.targetGoal.copy(this.target);
      this.radiusGoal = this.radius;
      this.phiGoal = this.phi;
      this.thetaGoal = this.theta;

      if (u >= 1) {
        this.target.copy(this.flight.toTarget);
        this.targetGoal.copy(this.flight.toTarget);
        this.radius = this.radiusGoal = this.flight.toRadius;
        this.phi = this.phiGoal = this.flight.toPhi;
        this.theta = this.thetaGoal = this.flight.toTheta;
        this.flight = null;
      }
    } else {
      const damp = 1 - Math.exp(-safeDt * 8.5);
      this.target.lerp(this.targetGoal, damp);
      this.radius += (this.radiusGoal - this.radius) * damp;
      this.phi += (this.phiGoal - this.phi) * damp;
      this.theta += (this.thetaGoal - this.theta) * damp;
    }

    this.spherical.set(this.radius, this.phi, this.theta);
    this.tmpOffset.setFromSpherical(this.spherical);
    camera.position.copy(this.target).add(this.tmpOffset);
    camera.lookAt(this.target);
  }

  /**
   * Computes live explorer telemetry from current focal position & zoom magnification.
   */
  public getTelemetry(): ExplorerTelemetry {
    const rCenter = Math.hypot(this.target.x, this.target.z);
    const zoomMult = HORIZON_RADIUS / Math.max(MIN_ZOOM_RADIUS, this.radius);
    const zoomText = zoomMult < 10 ? `${zoomMult.toFixed(1)}×` : `${Math.round(zoomMult).toLocaleString()}×`;

    if (this.radius > 340) {
      return {
        region: 'Infinite Horizon',
        scaleText: '2 → ∞',
        zoomText,
        radiusFromCenter: rCenter
      };
    }

    // Invert r = 8.6 * exp(0.258 * turn) to report approximate prime scale at current focal radius
    const turn = Math.max(0, Math.log(Math.max(8.6, rCenter) / 8.6) / 0.258);

    if (rCenter < 8.5) {
      return {
        region: 'p mod 30 Core',
        scaleText: '2 → 200',
        zoomText,
        radiusFromCenter: rCenter
      };
    }
    if (turn <= 3.9) {
      const approxLogP = Math.max(0.3, (turn - 0.1) / 1.28);
      const approxP = Math.round(Math.pow(10, approxLogP));
      return {
        region: 'Inner Prime Spiral',
        scaleText: `~${approxP.toLocaleString()}`,
        zoomText,
        radiusFromCenter: rCenter
      };
    }
    if (turn <= 7.4) {
      const approxLogP = Math.max(0.3, (turn - 0.1) / 1.28);
      const approxP = Math.round(Math.pow(10, approxLogP));
      return {
        region: 'Prime Spiral Arms',
        scaleText: `~${approxP.toLocaleString()}`,
        zoomText,
        radiusFromCenter: rCenter
      };
    }
    if (turn <= 11.5) {
      const approxDigits = Math.max(7, Math.round(5.7 + 0.2383 * (Math.exp((turn - 7.396) / 0.305) - 1)));
      return {
        region: 'Outer Prime Spiral',
        scaleText: `~10^${approxDigits.toLocaleString()}`,
        zoomText,
        radiusFromCenter: rCenter
      };
    }
    if (turn <= 13.0) {
      return {
        region: 'Record Prime Frontier',
        scaleText: '24M – 41M digits',
        zoomText,
        radiusFromCenter: rCenter
      };
    }
    return {
      region: 'Uncharted Outer Horizon',
      scaleText: '> 41M digits → ∞',
      zoomText,
      radiusFromCenter: rCenter
    };
  }
}
