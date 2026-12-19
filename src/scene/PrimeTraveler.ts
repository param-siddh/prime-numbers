import * as THREE from 'three';
import { PrimeUniverseData } from './PrimeUniverse';
import { HORIZON_PHI, HORIZON_RADIUS } from './CameraRig';

export interface TravelerFrame {
  active: boolean;
  position: THREE.Vector3;
  cameraPos: THREE.Vector3;
  cameraLook: THREE.Vector3;
  crossedPrimeValue: number | null;
  crossedPrimeMod30: number;
  labelText: string;
  progress: number;
}

const TRAIL_LENGTH = 96;
const EARLY_PRIME_COUNT = 24; // Primes 2 .. 89

interface PrimeWaypoint {
  t: number; // approximate spline progress [0..1]
  value: number;
  mod30: number;
  position: THREE.Vector3;
}

/**
 * Liquid-smooth C2-continuous cinematic Prime Traveler:
 * Uses unified centripetal Catmull-Rom 3D splines for the glowing traveler comet,
 * camera dolly position, and look-at target — eliminating every act-boundary jump
 * and spherical-angle discontinuity.
 */
export class PrimeTraveler {
  public readonly group = new THREE.Group();
  public active = false;
  public progress = 0; // 0 .. 1
  private readonly totalDuration = 46.0; // seconds for the full seamless voyage

  private readonly headMesh: THREE.Points;
  private readonly headPosAttr: THREE.BufferAttribute;
  private readonly trailLine: THREE.Line;
  private readonly trailPosAttr: THREE.BufferAttribute;
  private readonly trailPoints: THREE.Vector3[] = [];
  private readonly rippleRing: THREE.Mesh;
  private readonly rippleMat: THREE.MeshBasicMaterial;
  private readonly headMat: THREE.ShaderMaterial;

  private travelerCurve: THREE.CatmullRomCurve3 | null = null;
  private cameraPosCurve: THREE.CatmullRomCurve3 | null = null;
  private cameraLookCurve: THREE.CatmullRomCurve3 | null = null;
  private primeWaypoints: PrimeWaypoint[] = [];

  private rippleAge = 10;
  private nextWaypointIdx = 0;
  private readonly curPos = new THREE.Vector3();
  private readonly curCamPos = new THREE.Vector3();
  private readonly curCamLook = new THREE.Vector3();
  private readonly smoothCamPos = new THREE.Vector3();
  private readonly smoothCamLook = new THREE.Vector3();

  constructor() {
    this.group.visible = false;

    // 1. Incandescent glowing star-bead head
    const headGeom = new THREE.BufferGeometry();
    this.headPosAttr = new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3);
    headGeom.setAttribute('position', this.headPosAttr);

    this.headMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) }
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uPixelRatio;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float dist = max(2.0, -mv.z);
          float pulse = 1.0 + sin(uTime * 4.5) * 0.1;
          gl_PointSize = clamp((360.0 / dist) * uPixelRatio * pulse, 12.0, 42.0 * uPixelRatio);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv);
          if (d > 0.5) discard;
          float core = exp(-d * d * 55.0);
          float inner = exp(-d * d * 16.0) * 0.85;
          float outer = exp(-d * d * 5.5) * 0.42;
          vec3 col = mix(vec3(0.22, 0.98, 0.85), vec3(1.0, 0.86, 0.48), inner);
          col = mix(col, vec3(1.0, 1.0, 1.0), core);
          float a = clamp(core + inner + outer, 0.0, 1.0);
          gl_FragColor = vec4(col * a, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.headMesh = new THREE.Points(headGeom, this.headMat);
    this.headMesh.frustumCulled = false;
    this.group.add(this.headMesh);

    // 2. Silky fading comet trail ribbon
    const trailPositions = new Float32Array(TRAIL_LENGTH * 3);
    const trailAlphas = new Float32Array(TRAIL_LENGTH);
    const trailColors = new Float32Array(TRAIL_LENGTH * 3);
    const col = new THREE.Color();

    for (let i = 0; i < TRAIL_LENGTH; i++) {
      const f = i / (TRAIL_LENGTH - 1);
      trailAlphas[i] = Math.pow(1.0 - f, 1.9) * 0.92;
      if (f < 0.25) {
        col.set('#fff6d6').lerp(new THREE.Color('#ffd166'), f / 0.25);
      } else if (f < 0.65) {
        col.set('#ffd166').lerp(new THREE.Color('#38f9d7'), (f - 0.25) / 0.4);
      } else {
        col.set('#38f9d7').lerp(new THREE.Color('#d946ef'), (f - 0.65) / 0.35);
      }
      trailColors[i * 3] = col.r;
      trailColors[i * 3 + 1] = col.g;
      trailColors[i * 3 + 2] = col.b;
      this.trailPoints.push(new THREE.Vector3());
    }

    const trailGeom = new THREE.BufferGeometry();
    this.trailPosAttr = new THREE.BufferAttribute(trailPositions, 3);
    trailGeom.setAttribute('position', this.trailPosAttr);
    trailGeom.setAttribute('aColor', new THREE.BufferAttribute(trailColors, 3));
    trailGeom.setAttribute('aAlpha', new THREE.BufferAttribute(trailAlphas, 1));

    const trailMat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha < 0.005) discard;
          gl_FragColor = vec4(vColor * vAlpha, vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.trailLine = new THREE.Line(trailGeom, trailMat);
    this.trailLine.frustumCulled = false;
    this.group.add(this.trailLine);

    // 3. Expanding prime-crossing pulse ring
    const ringGeom = new THREE.RingGeometry(0.7, 0.86, 48);
    this.rippleMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.rippleRing = new THREE.Mesh(ringGeom, this.rippleMat);
    this.rippleRing.visible = false;
    this.group.add(this.rippleRing);
  }

  /**
   * Constructs one single C2-continuous centripetal Catmull-Rom journey starting seamlessly
   * from the user's current camera position & lookAt target!
   */
  private buildContinuousSplines(
    universe: PrimeUniverseData,
    startCamPos: THREE.Vector3,
    startCamLook: THREE.Vector3,
    horizonRadius: number
  ): void {
    const tPts: THREE.Vector3[] = [];
    const cPosPts: THREE.Vector3[] = [];
    const cLookPts: THREE.Vector3[] = [];
    this.primeWaypoints = [];

    const p0 = universe.placedPrimes[0].position; // Prime 2

    // Helper: compute an outward-and-above cinematic camera offset from a point on the spiral
    const spiralCamOffset = (pt: THREE.Vector3, dist: number, height: number, leadRad: number): THREE.Vector3 => {
      const ang = Math.atan2(pt.z, pt.x) + leadRad;
      const rBase = Math.hypot(pt.x, pt.z);
      const rCam = rBase + dist;
      return new THREE.Vector3(Math.cos(ang) * rCam, pt.y + height, Math.sin(ang) * rCam);
    };

    // --- INTRO GLIDE (seamlessly dives from user's current camera straight down to Prime 2!) ---
    const entryCamPos = spiralCamOffset(p0, 12.5, 5.8, -0.55);
    const midIntroCam = startCamPos.clone().lerp(entryCamPos, 0.55);
    midIntroCam.y = Math.max(midIntroCam.y, 48);
    const midIntroLook = startCamLook.clone().lerp(p0, 0.65);

    // Push synchronized keyframes (every entry adds 1 point to all 3 curves so they stay 100% locked!)
    const pushStep = (tr: THREE.Vector3, cp: THREE.Vector3, cl: THREE.Vector3): void => {
      tPts.push(tr.clone());
      cPosPts.push(cp.clone());
      cLookPts.push(cl.clone());
    };

    // Intro descent (2 smooth control steps while traveler waits softly glowing on Prime 2)
    pushStep(p0, startCamPos, startCamLook);
    pushStep(p0, midIntroCam, midIntroLook);
    pushStep(p0, entryCamPos, p0);

    // --- PHASE 1: GLIDING THROUGH EARLY PRIMES (2 -> 89) WITH GRACEFUL PRIME-GAP ARCS ---
    const earlyCount = Math.min(EARLY_PRIME_COUNT, universe.placedPrimes.length);
    const earlyStartIdx = tPts.length;
    for (let i = 0; i < earlyCount; i++) {
      const pp = universe.placedPrimes[i];
      const next = universe.placedPrimes[Math.min(earlyCount - 1, i + 1)];
      const look = pp.position.clone().lerp(next.position, 0.35);
      const frac = i / (earlyCount - 1);
      const camPos = spiralCamOffset(pp.position, 11.5 + frac * 4.5, 5.4 + frac * 2.2, -0.45 + frac * 0.15);

      pushStep(pp.position, camPos, look);

      // Add smooth crest midpoint between consecutive primes so the traveler gracefully arcs over the gap
      if (i < earlyCount - 1) {
        const gap = next.record.value - pp.record.value;
        const mid = pp.position.clone().lerp(next.position, 0.5);
        const span = pp.position.distanceTo(next.position);
        mid.y += (0.42 + Math.pow(Math.min(gap, 20), 0.72) * 0.3 + span * 0.2) * 0.78;
        const midCam = spiralCamOffset(mid, 12.0 + frac * 4.5, 5.8 + frac * 2.2, -0.42 + frac * 0.15);
        pushStep(mid, midCam, next.position);
      }
    }

    // --- PHASE 2: COILING SMOOTHLY INTO & UP THE CENTRAL p mod 30 CRYSTAL CORE ---
    const coreSteps = 14;
    for (let k = 1; k <= coreSteps; k++) {
      const f = k / coreSteps;
      const ang = Math.atan2(universe.placedPrimes[earlyCount - 1].position.z, universe.placedPrimes[earlyCount - 1].position.x) + f * Math.PI * 3.2;
      const rCore = THREE.MathUtils.lerp(13.5, 5.8, Math.sin(Math.min(1, f * 1.4) * Math.PI * 0.5));
      const tr = new THREE.Vector3(Math.cos(ang) * rCore, -3.5 + f * 9.0, Math.sin(ang) * rCore);
      const camAng = ang - 0.55;
      const camR = 20 + f * 14;
      const cp = new THREE.Vector3(Math.cos(camAng) * camR, 8 + f * 14, Math.sin(camAng) * camR);
      const cl = new THREE.Vector3(0, -0.5 + f * 3.5, 0);
      pushStep(tr, cp, cl);
    }

    // --- PHASE 3: FLOWING OUT ALONG THE BOLD LUMINOUS SPIRAL PAST S-WAVE BRIDGES & MERSENNE BLOOMS ---
    const spiralSteps = 28;
    const startTurn = 4.2;
    const torusTurn = 11.88;
    for (let k = 1; k <= spiralSteps; k++) {
      const f = k / spiralSteps;
      const turn = startTurn + f * (torusTurn - startTurn);
      const tr = universe.spiralPositionAtTurn(turn);
      tr.y = Math.sin(turn * Math.PI * 3) * 0.65 + 0.5;

      // Sweeping cinema dolly floating gracefully outside and above the spiral, looking across the S-waves toward center
      const ang = turn * Math.PI * 2;
      const rCur = Math.hypot(tr.x, tr.z);
      const camAng = ang - 0.42;
      const camR = rCur + 34 + f * 26;
      const camY = 26 + f * 32;
      const cp = new THREE.Vector3(Math.cos(camAng) * camR, camY, Math.sin(camAng) * camR);
      const cl = tr.clone().multiplyScalar(0.68 + f * 0.16);
      pushStep(tr, cp, cl);
    }

    // --- PHASE 4A: GRACEFUL ORBIT AROUND M82589933 (2018 TORUS KNOT) ---
    const torus = universe.torusCenter;
    const torusBaseAng = Math.atan2(torus.z, torus.x);
    const torusSteps = 10;
    for (let k = 1; k <= torusSteps; k++) {
      const f = k / torusSteps;
      const a = torusBaseAng + f * Math.PI * 1.85;
      const tr = new THREE.Vector3(
        torus.x + Math.cos(a) * 18.5,
        torus.y + Math.sin(a * 2) * 4.8,
        torus.z + Math.sin(a) * 18.5
      );
      const camAng = torusBaseAng - 0.35 + f * 0.85;
      const cp = new THREE.Vector3(
        torus.x + Math.cos(camAng) * 58,
        torus.y + 24 - f * 4,
        torus.z + Math.sin(camAng) * 58
      );
      pushStep(tr, cp, torus);
    }

    // --- PHASE 4B: GLIDING ACROSS OUTER RING TO M136279841 MONOLITH & SPIRALING UP IT ---
    const monoBase = universe.monolithBase;
    const monoH = universe.monolithHeight;
    const monoTurn = 12.38;
    const bridgeSteps = 6;
    for (let k = 1; k <= bridgeSteps; k++) {
      const f = k / bridgeSteps;
      const turn = torusTurn + f * (monoTurn - torusTurn);
      const tr = universe.spiralPositionAtTurn(turn);
      tr.y = 2.0 + Math.sin(f * Math.PI) * 3.0;
      const ang = turn * Math.PI * 2;
      const rCur = Math.hypot(tr.x, tr.z);
      const cp = new THREE.Vector3(
        Math.cos(ang - 0.3) * (rCur + 62),
        26 + f * 6,
        Math.sin(ang - 0.3) * (rCur + 62)
      );
      const cl = tr.clone().lerp(monoBase.clone().add(new THREE.Vector3(0, 26, 0)), f);
      pushStep(tr, cp, cl);
    }

    const monoBaseAng = Math.atan2(monoBase.z, monoBase.x);
    const monoSteps = 16;
    for (let k = 1; k <= monoSteps; k++) {
      const f = k / monoSteps;
      const a = monoBaseAng + f * Math.PI * 3.6;
      const waist = 0.56 + 0.54 * Math.pow(2 * f - 1, 2);
      const r = 19.5 * waist * 1.18;
      const tr = new THREE.Vector3(
        monoBase.x + Math.cos(a) * r,
        monoBase.y + f * monoH,
        monoBase.z + Math.sin(a) * r
      );
      const camAng = monoBaseAng - 0.25 + f * 0.95;
      const cp = new THREE.Vector3(
        monoBase.x + Math.cos(camAng) * (94 + f * 24),
        monoBase.y + 22 + f * (monoH * 0.78),
        monoBase.z + Math.sin(camAng) * (94 + f * 24)
      );
      const cl = new THREE.Vector3(monoBase.x, monoBase.y + 18 + f * (monoH * 0.65), monoBase.z);
      pushStep(tr, cp, cl);
    }

    // --- PHASE 5: SOARING OUT ON THE INFINITE ARM + SILKY PULLBACK TO INFINITE HORIZON ---
    const horizonEndCam = new THREE.Vector3(
      0,
      horizonRadius * Math.cos(HORIZON_PHI),
      horizonRadius * Math.sin(HORIZON_PHI)
    );
    const lastMonoCam = cPosPts[cPosPts.length - 1].clone();
    const lastMonoLook = cLookPts[cLookPts.length - 1].clone();
    const exitSteps = 10;
    for (let k = 1; k <= exitSteps; k++) {
      const f = k / exitSteps;
      const ease = f * f * (3 - 2 * f);
      const turn = monoTurn + f * 3.2;
      const tr = universe.spiralPositionAtTurn(turn);
      tr.y = (1 - ease) * monoH * 0.35;

      // Smooth arcing pullback straight into the exact Infinite Horizon overhead view
      const cp = lastMonoCam.clone().lerp(horizonEndCam, ease);
      cp.y += Math.sin(f * Math.PI) * 45;
      const cl = lastMonoLook.clone().lerp(new THREE.Vector3(0, 0, 0), ease);
      pushStep(tr, cp, cl);
    }

    // Build centripetal Catmull-Rom splines (guaranteed smooth C2 curvature with zero overshoot!)
    this.travelerCurve = new THREE.CatmullRomCurve3(tPts, false, 'centripetal', 0.5);
    this.cameraPosCurve = new THREE.CatmullRomCurve3(cPosPts, false, 'centripetal', 0.5);
    this.cameraLookCurve = new THREE.CatmullRomCurve3(cLookPts, false, 'centripetal', 0.5);

    // Map early prime indices to their approximate spline progress `t` for crisp ripple/chime triggers
    const totalCtrl = tPts.length - 1;
    for (let i = 0; i < earlyCount; i++) {
      const ctrlIdx = earlyStartIdx + i * 2;
      const pp = universe.placedPrimes[i];
      this.primeWaypoints.push({
        t: ctrlIdx / totalCtrl,
        value: pp.record.value,
        mod30: pp.record.mod30,
        position: pp.position.clone()
      });
    }
  }

  public start(
    universe: PrimeUniverseData,
    currentCamPos: THREE.Vector3,
    currentCamLook: THREE.Vector3,
    horizonRadius = HORIZON_RADIUS
  ): void {
    this.buildContinuousSplines(universe, currentCamPos, currentCamLook, horizonRadius);
    this.active = true;
    this.progress = 0;
    this.nextWaypointIdx = 0;
    this.rippleAge = 10;
    this.group.visible = true;

    const startPos = universe.placedPrimes[0].position;
    this.curPos.copy(startPos);
    this.smoothCamPos.copy(currentCamPos);
    this.smoothCamLook.copy(currentCamLook);

    for (const pt of this.trailPoints) {
      pt.copy(startPos);
    }
    this.syncGeometry();
  }

  public stop(): void {
    this.active = false;
    this.group.visible = false;
    this.rippleRing.visible = false;
  }

  public setPixelRatio(pr: number): void {
    this.headMat.uniforms.uPixelRatio.value = pr;
  }

  private triggerRipple(pos: THREE.Vector3, colorHex: string): void {
    this.rippleAge = 0;
    this.rippleRing.position.copy(pos);
    this.rippleRing.visible = true;
    this.rippleMat.color.set(colorHex);
  }

  private syncGeometry(): void {
    this.headPosAttr.setXYZ(0, this.curPos.x, this.curPos.y, this.curPos.z);
    this.headPosAttr.needsUpdate = true;

    for (let i = 0; i < TRAIL_LENGTH; i++) {
      const p = this.trailPoints[i];
      this.trailPosAttr.setXYZ(i, p.x, p.y, p.z);
    }
    this.trailPosAttr.needsUpdate = true;
  }

  public update(dt: number, elapsed: number, camera: THREE.PerspectiveCamera): TravelerFrame {
    this.headMat.uniforms.uTime.value = elapsed;

    if (!this.active || !this.travelerCurve || !this.cameraPosCurve || !this.cameraLookCurve) {
      return {
        active: false,
        position: this.curPos,
        cameraPos: this.smoothCamPos,
        cameraLook: this.smoothCamLook,
        crossedPrimeValue: null,
        crossedPrimeMod30: 0,
        labelText: '',
        progress: this.progress
      };
    }

    const safeDt = Math.min(dt, 0.05);
    this.progress += safeDt / this.totalDuration;

    if (this.progress >= 1.0) {
      this.progress = 1.0;
      this.stop();
      return {
        active: false,
        position: this.curPos,
        cameraPos: this.smoothCamPos,
        cameraLook: this.smoothCamLook,
        crossedPrimeValue: null,
        crossedPrimeMod30: 0,
        labelText: '',
        progress: 1.0
      };
    }

    const t = this.progress;

    // Sample all 3 C2-continuous splines at the exact same smooth parameter `t`
    this.travelerCurve.getPoint(t, this.curPos);
    this.cameraPosCurve.getPoint(t, this.curCamPos);
    this.cameraLookCurve.getPoint(t, this.curCamLook);

    // Second-order silky Cartesian damping on camera dolly & lookAt (zero jitter, zero gimbal flips!)
    const camDamp = 1 - Math.exp(-safeDt * 6.5);
    this.smoothCamPos.lerp(this.curCamPos, camDamp);
    this.smoothCamLook.lerp(this.curCamLook, camDamp);

    // Check early prime crossings for subtle pulse ring & chime
    let crossedPrimeValue: number | null = null;
    let crossedPrimeMod30 = 0;
    while (
      this.nextWaypointIdx < this.primeWaypoints.length &&
      t >= this.primeWaypoints[this.nextWaypointIdx].t
    ) {
      const wp = this.primeWaypoints[this.nextWaypointIdx];
      crossedPrimeValue = wp.value;
      crossedPrimeMod30 = wp.mod30;
      this.triggerRipple(wp.position, '#ffd166');
      this.nextWaypointIdx++;
    }

    // Minimalist contextual label beside the traveler orb
    let labelText = '';
    const lastPassed = this.nextWaypointIdx > 0 ? this.primeWaypoints[this.nextWaypointIdx - 1] : null;
    if (t < 0.03) {
      labelText = '';
    } else if (lastPassed && t < 0.39) {
      const v = lastPassed.value;
      labelText =
        v === 2
          ? '2 · only even prime'
          : v === 17
          ? '17 · Fermat prime'
          : v === 31
          ? '31 = 2⁵ − 1 · Mersenne'
          : v.toString();
    } else if (t < 0.49) {
      labelText = 'p mod 30';
    } else if (t < 0.70) {
      labelText = '';
    } else if (t < 0.79) {
      labelText = 'M82589933 · 24.8M digits';
    } else if (t < 0.92) {
      labelText = 'M136279841 · 41,024,320 digits';
    } else {
      labelText = '→ ∞';
    }

    // Shift silky comet trail
    for (let i = TRAIL_LENGTH - 1; i > 0; i--) {
      this.trailPoints[i].copy(this.trailPoints[i - 1]);
    }
    this.trailPoints[0].copy(this.curPos);
    this.syncGeometry();

    // Update prime-crossing pulse ripple
    if (this.rippleAge < 0.85) {
      this.rippleAge += safeDt;
      const rf = this.rippleAge / 0.85;
      this.rippleRing.lookAt(camera.position);
      this.rippleRing.scale.setScalar(0.5 + rf * 3.0);
      this.rippleMat.opacity = (1.0 - rf) * 0.68;
      if (rf >= 1.0) this.rippleRing.visible = false;
    }

    return {
      active: true,
      position: this.curPos,
      cameraPos: this.smoothCamPos,
      cameraLook: this.smoothCamLook,
      crossedPrimeValue,
      crossedPrimeMod30,
      labelText,
      progress: this.progress
    };
  }
}
