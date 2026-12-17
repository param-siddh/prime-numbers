import * as THREE from 'three';
import {
  LANE_COLORS_HEX,
  MILESTONE_PRIMES,
  MOD30_LANES,
  MilestonePrime,
  PrimeRecord,
  getMod30Lane,
  getMonolithDigitChunks,
  getPrimeColorHex,
  log10BigInt,
  logPToSpiralTurn,
  spiralTurnToRadius
} from '../math/primes';
import { createFilamentMaterial, createGlowPointMaterial } from './shaders';

export interface PlacedPrime {
  record: PrimeRecord;
  position: THREE.Vector3;
  turn: number;
}

export interface PlacedMilestone {
  milestone: MilestonePrime;
  position: THREE.Vector3;
  lookTarget: THREE.Vector3;
}

export interface MonolithLabelAnchor {
  text: string;
  position: THREE.Vector3;
}

export interface DynamicLabelAnchor {
  text: string;
  position: THREE.Vector3;
  special?: boolean;
}

export interface PrimeUniverseLayers {
  arches: THREE.Group;
  helix: THREE.Group;
  records: THREE.Group;
  vortex: THREE.Group;
}

export interface PrimeUniverseData {
  root: THREE.Group;
  layers: PrimeUniverseLayers;
  placedPrimes: PlacedPrime[];
  placedMilestones: PlacedMilestone[];
  monolithChunks: MonolithLabelAnchor[];
  dynamicLabels: DynamicLabelAnchor[];
  monolithBase: THREE.Vector3;
  monolithHeight: number;
  torusCenter: THREE.Vector3;
  materials: THREE.ShaderMaterial[];
  highlightRing: THREE.Mesh;
  spiralPositionAtTurn: (turn: number) => THREE.Vector3;
  primeValueToSpiralPos: (p: number | bigint) => { position: THREE.Vector3; turn: number };
  setFocusGapBridge: (
    centerPos: THREE.Vector3,
    prevPos: THREE.Vector3 | null,
    nextPos: THREE.Vector3 | null,
    colorHex: string,
    gapPrev: number,
    gapNext: number
  ) => void;
  showDynamicPrimeCluster: (record: PrimeRecord) => THREE.Vector3;
  clearDynamicPrimeCluster: () => void;
  dispose: () => void;
}

/**
 * Maps a continuous turn value `turn` onto the unified planar logarithmic spiral (XZ plane).
 */
export function spiralPositionAtTurn(turn: number): THREE.Vector3 {
  const theta = turn * Math.PI * 2;
  const r = spiralTurnToRadius(turn);
  return new THREE.Vector3(Math.cos(theta) * r, 0, Math.sin(theta) * r);
}

/**
 * Exact continuous 3D spiral position for ANY prime number (from 2 up to arbitrarily large BigInts).
 */
export function primeValueToSpiralPos(p: number | bigint): { position: THREE.Vector3; turn: number } {
  const bv = typeof p === 'bigint' ? p : BigInt(p);
  const logP = log10BigInt(bv);
  const turn = logPToSpiralTurn(logP);
  const base = spiralPositionAtTurn(turn);

  const mod30 = Number(((bv % 30n) + 30n) % 30n);
  const lane = getMod30Lane(mod30);
  const laneFrac = lane >= 0 ? (lane - 3.5) / 3.5 : 0;

  const bandWidth = logP < 2.2 ? 0.35 : Math.min(2.6, 0.45 + (logP - 2.2) * 0.58);
  const dir = base.clone().normalize();
  const pos = base.clone().addScaledVector(dir, laneFrac * bandWidth);

  const yAmp = logP < 2.2 ? 0.25 : 0.75;
  pos.y = Math.sin(turn * 10 + (mod30 / 30) * Math.PI * 2) * yAmp + laneFrac * 0.45;

  return { position: pos, turn };
}

function spectralColor(t: number, out = new THREE.Color()): THREE.Color {
  const h = ((t % 1) + 1) % 1;
  const hue = (0.48 + h * 0.94) % 1;
  out.setHSL(hue, 0.95, 0.6);
  return out;
}

class FilamentBuilder {
  positions: number[] = [];
  colors: number[] = [];
  alphas: number[] = [];
  flows: number[] = [];

  addPolyline(
    pts: THREE.Vector3[],
    colorFn: (u: number, out: THREE.Color) => void,
    alphaFn: (u: number) => number,
    flowOffset = 0
  ): void {
    const c0 = new THREE.Color();
    const c1 = new THREE.Color();
    const n = pts.length;
    if (n < 2) return;
    for (let i = 0; i < n - 1; i++) {
      const u0 = i / (n - 1);
      const u1 = (i + 1) / (n - 1);
      const p0 = pts[i];
      const p1 = pts[i + 1];
      colorFn(u0, c0);
      colorFn(u1, c1);
      const a0 = alphaFn(u0);
      const a1 = alphaFn(u1);

      this.positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
      this.colors.push(c0.r, c0.g, c0.b, c1.r, c1.g, c1.b);
      this.alphas.push(a0, a1);
      this.flows.push(u0 + flowOffset, u1 + flowOffset);
    }
  }

  build(material: THREE.ShaderMaterial): THREE.LineSegments {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geom.setAttribute('aColor', new THREE.Float32BufferAttribute(this.colors, 3));
    geom.setAttribute('aAlpha', new THREE.Float32BufferAttribute(this.alphas, 1));
    geom.setAttribute('aFlow', new THREE.Float32BufferAttribute(this.flows, 1));
    return new THREE.LineSegments(geom, material);
  }
}

function addFeatheredArch(
  builder: FilamentBuilder,
  a: THREE.Vector3,
  b: THREE.Vector3,
  gap: number,
  colorHex: string,
  strands = 7,
  heightScale = 1.0,
  alphaMult = 0.65
): void {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const up = new THREE.Vector3(0, 1, 0);
  const span = a.distanceTo(b);
  const tangent = b.clone().sub(a);
  if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0);
  tangent.normalize();
  const side = new THREE.Vector3().crossVectors(tangent, up).normalize();

  const col = new THREE.Color(colorHex);
  const alt = col.clone().offsetHSL(0.08, 0, 0.06);
  const baseH = (0.45 + Math.pow(Math.min(gap, 40), 0.78) * 0.36 + span * 0.25) * heightScale;

  for (let s = 0; s < strands; s++) {
    const sf = strands === 1 ? 0.5 : s / (strands - 1);
    const ctrl = mid
      .clone()
      .addScaledVector(up, baseH * (0.52 + sf * 0.78))
      .addScaledVector(side, (sf - 0.5) * Math.min(1.6, 0.28 + span * 0.16));

    const curve = new THREE.QuadraticBezierCurve3(a, ctrl, b);
    const pts = curve.getPoints(20);
    const strandAlpha = (1.0 - Math.abs(sf - 0.35) * 0.65) * alphaMult;

    builder.addPolyline(
      pts,
      (u, out) => out.copy(col).lerp(alt, u * 0.6 + sf * 0.35),
      (u) => strandAlpha * (0.25 + 0.75 * Math.sin(u * Math.PI)),
      sf * 0.25
    );
  }
}

/**
 * Adds a source-video-accurate feathered S-curve / gull-wing silk-ribbon wave bridge
 * sweeping across the dark inter-turn void from turn `turnStart` out to kiss turn `turnStart + 1`.
 */
function addInterTurnSWaveRibbon(
  builder: FilamentBuilder,
  turnStart: number,
  hueBase: number,
  strandCount: number,
  gapIntensity: number,
  alphaScale: number,
  reachFullTurn: boolean
): void {
  const baseTheta = turnStart * Math.PI * 2;
  const rInner = spiralTurnToRadius(turnStart);
  const rOuter = spiralTurnToRadius(turnStart + 1.0);
  const radialGap = rOuter - rInner;

  // Angular sweep across the turn-to-turn bridge (gives the iconic curved gull-wing / S-wave silhouette!)
  const sweepSign = 1.0;
  const baseSweep = (0.38 + gapIntensity * 0.16) * sweepSign; // radians
  const sWaveCrest = (0.26 + gapIntensity * 0.12) * sweepSign;

  const segs = 28;
  const cStart = new THREE.Color();
  const cMid = new THREE.Color();
  const cEnd = new THREE.Color();

  for (let s = 0; s < strandCount; s++) {
    const sf = strandCount === 1 ? 0.5 : s / (strandCount - 1); // 0 (leading edge) -> 1 (feathered tail)
    // Stagger each silk strand in angle, sharpness of S-crest, and subtle 3D vertical billow
    const thetaOffset = (sf - 0.5) * (0.14 + gapIntensity * 0.05);
    const crestSharpness = 0.68 + sf * 0.58;
    const radialReach = reachFullTurn
      ? 0.995 - Math.abs(sf - 0.25) * 0.03
      : 0.58 + sf * 0.34;
    const yBillow = (sf - 0.45) * radialGap * 0.14;

    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= segs; k++) {
      const u = k / segs; // 0 = inner spiral turn, 1 = outer spiral turn
      // Smooth S-shaped radial progression with crisp inflection near u = 0.45..0.65
      const easeR = u * u * (3 - 2 * u);
      const radialMod = easeR + Math.sin(u * Math.PI * 2) * 0.065 * (0.5 + sf * 0.7);
      const r = rInner + radialGap * radialReach * THREE.MathUtils.clamp(radialMod, 0, 1.02);

      // Iconic S-curve / gull-wing angular bend: departs tangentially, whips forward into a crisp elbow crest, then glides tangentially into outer ring!
      const sCurve = Math.sin(u * Math.PI * 2) * sWaveCrest * crestSharpness * Math.sin(u * Math.PI);
      const whip = Math.pow(Math.sin(u * Math.PI), 1.4) * (0.12 + sf * 0.09);
      const theta = baseTheta + thetaOffset * (1.0 - 0.45 * u) + baseSweep * u + sCurve + whip;

      // Subtle 3D vertical aurora wave so orbiting/traveling shows rich 3D depth!
      const y = Math.sin(u * Math.PI) * yBillow + Math.sin(u * Math.PI * 2 + sf * 1.4) * radialGap * 0.045;

      pts.push(new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r));
    }

    // Color transitions gracefully across the silk sheet (leading edge brightest/warmest -> trailing edge deeper iridescent hue)
    cStart.setHSL((hueBase + sf * 0.07) % 1, 0.95, 0.64 - sf * 0.12);
    cMid.setHSL((hueBase + 0.06 + sf * 0.09) % 1, 0.98, 0.58 - sf * 0.1);
    cEnd.setHSL((hueBase + 0.12 + sf * 0.06) % 1, 0.92, 0.52 - sf * 0.1);

    // Leading filament crispest, trailing filaments softly feathered
    const strandFade = (1.0 - sf * 0.52) * alphaScale;

    builder.addPolyline(
      pts,
      (u, out) => {
        if (u < 0.5) out.copy(cStart).lerp(cMid, u * 2);
        else out.copy(cMid).lerp(cEnd, (u - 0.5) * 2);
      },
      (u) => {
        // Gentle bright flare at the S-crest, silky smooth feathering at both spiral attachment points
        const envelope = 0.22 + 0.78 * Math.pow(Math.sin(u * Math.PI), 0.65);
        return strandFade * envelope;
      },
      turnStart * 0.3 + sf * 0.15
    );
  }
}

/**
 * Builds the detailed unified 3D Prime Spiral galaxy faithfully capturing the source video's:
 * - Bold incandescent white-iridescent spiral turns
 * - Feathered S-curve / gull-wing silk-ribbon bridges spanning between consecutive turns
 * - Dense 360° curved radial turbine feather-whiskers around the inner spiral core
 * - Scalloped prime-gap wave crests & multi-strand arches
 * - Central p mod 30 8-lobed crystal core
 * - 41,538 real computed primes (2 .. 499,979) + 220 outer decade primes (10^6 .. 10^18)
 * - Historical Mersenne sculptures (M521 .. M82589933 torus .. M136279841 41,024-dot monolith)
 * - Sweeping outer rainbow vortex wave-sheets
 */
export function buildPrimeUniverse(catalog: PrimeRecord[]): PrimeUniverseData {
  const root = new THREE.Group();
  const archesGroup = new THREE.Group();
  const helixGroup = new THREE.Group();
  const recordsGroup = new THREE.Group();
  const vortexGroup = new THREE.Group();
  const corePrimesGroup = new THREE.Group();
  const dynamicGroup = new THREE.Group();
  const focusBridgeGroup = new THREE.Group();

  root.add(corePrimesGroup, archesGroup, helixGroup, recordsGroup, vortexGroup, dynamicGroup, focusBridgeGroup);

  const materials: THREE.ShaderMaterial[] = [];
  const placedPrimes: PlacedPrime[] = [];
  const placedMilestones: PlacedMilestone[] = [];
  const monolithChunks: MonolithLabelAnchor[] = [];
  const dynamicLabels: DynamicLabelAnchor[] = [];

  // =========================================================================
  // 1. ALL 41,538 REAL COMPUTED PRIMES + OUTER DECADE PRIMES (2 .. 10^18)
  // =========================================================================
  const primePositions: number[] = [];
  const primeColors: number[] = [];
  const primeSizes: number[] = [];
  const primePhases: number[] = [];
  const primeAlphas: number[] = [];
  const tmpColor = new THREE.Color();

  for (let i = 0; i < catalog.length; i++) {
    const rec = catalog[i];
    const pKey = rec.bigValue ?? rec.value;
    const { position, turn } = primeValueToSpiralPos(pKey);

    const isOuterAnchor = rec.bigValue !== undefined;
    const isSpecial =
      rec.value === 2 ||
      rec.value === 17 ||
      rec.value === 31 ||
      rec.value === 127 ||
      rec.value === 257 ||
      rec.value === 8191 ||
      rec.value === 65537 ||
      rec.value === 131071;

    let size = 0.44;
    let alpha = 0.28;
    if (isOuterAnchor) {
      size = 1.05;
      alpha = 0.88;
    } else if (i < 30) {
      size = isSpecial ? 1.65 : 1.22;
      alpha = 0.96;
    } else if (i < 350) {
      size = isSpecial ? 1.28 : 0.78;
      alpha = 0.72;
    } else if (i < 4000) {
      size = isSpecial ? 1.1 : 0.54;
      alpha = 0.46;
    } else {
      size = isSpecial ? 1.05 : 0.42;
      alpha = isSpecial ? 0.88 : 0.3;
    }

    tmpColor.set(getPrimeColorHex(pKey));
    primePositions.push(position.x, position.y, position.z);
    primeColors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    primeSizes.push(size);
    primePhases.push(i * 0.23);
    primeAlphas.push(alpha);

    placedPrimes.push({ record: rec, position, turn });
  }

  const primePointMat = createGlowPointMaterial({
    sizeScale: 1.0,
    opacity: 0.94,
    pulseStrength: 0.06,
    whiteCore: 0.5,
    maxPointSize: 18.0
  });
  materials.push(primePointMat);
  const primeGeom = new THREE.BufferGeometry();
  primeGeom.setAttribute('position', new THREE.Float32BufferAttribute(primePositions, 3));
  primeGeom.setAttribute('aColor', new THREE.Float32BufferAttribute(primeColors, 3));
  primeGeom.setAttribute('aSize', new THREE.Float32BufferAttribute(primeSizes, 1));
  primeGeom.setAttribute('aPhase', new THREE.Float32BufferAttribute(primePhases, 1));
  primeGeom.setAttribute('aAlpha', new THREE.Float32BufferAttribute(primeAlphas, 1));
  corePrimesGroup.add(new THREE.Points(primeGeom, primePointMat));

  // =========================================================================
  // 2. CENTRAL p mod 30 CRYSTAL CORE + RADIAL FEATHER-WHISKERS
  // =========================================================================
  const helixMat = createFilamentMaterial({ opacity: 0.88, shimmer: 0.12 });
  materials.push(helixMat);
  const helixBuilder = new FilamentBuilder();

  // 8-lobed mod-30 glowing crystal core at (0, 0, 0)
  for (let l = 0; l < MOD30_LANES.length; l++) {
    const rClass = MOD30_LANES[l];
    const angle = (rClass / 30) * Math.PI * 2;
    const laneCol = new THREE.Color(LANE_COLORS_HEX[l]);
    const railPts: THREE.Vector3[] = [];
    for (let k = 0; k <= 24; k++) {
      const f = k / 24;
      const r = 5.4 + Math.cos(angle * 4) * 0.4 + f * 0.7;
      railPts.push(new THREE.Vector3(Math.cos(angle) * r, -5.2 + f * 11.2, Math.sin(angle) * r));
    }
    helixBuilder.addPolyline(
      railPts,
      (_u, out) => out.copy(laneCol),
      (u) => 0.28 * Math.sin(u * Math.PI) + 0.06,
      l * 0.125
    );
  }

  // First 180 primes' mod-30 harmonic arcs wrapping the core lantern
  for (let i = 3; i < Math.min(185, catalog.length - 1); i++) {
    const a = catalog[i];
    const b = catalog[i + 1];
    const fA = (i - 3) / 182;
    const fB = (i - 2) / 182;
    const angA = (a.mod30 / 30) * Math.PI * 2;
    let angB = (b.mod30 / 30) * Math.PI * 2;
    if (angB <= angA) angB += Math.PI * 2;
    const colA = new THREE.Color(getPrimeColorHex(a.value));
    const colB = new THREE.Color(getPrimeColorHex(b.value));
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 10; k++) {
      const u = k / 10;
      const ang = angA + (angB - angA) * u;
      const r = 5.4 + Math.sin(u * Math.PI) * (0.55 + Math.min(a.gapNext, 18) * 0.08) + fA * 0.7;
      const y = -4.8 + (fA + (fB - fA) * u) * 10.2;
      pts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
    }
    helixBuilder.addPolyline(
      pts,
      (u, out) => out.copy(colA).lerp(colB, u),
      (u) => 0.38 * (0.3 + 0.7 * Math.sin(u * Math.PI)),
      i * 0.04
    );
  }

  // Dense 360° curved radial turbine feather-whiskers around the inner spiral ring (matching user's image!)
  const WHISKER_COUNT = 84;
  const innerRingR = spiralTurnToRadius(6.8); // ~49.7
  for (let w = 0; w < WHISKER_COUNT; w++) {
    const wf = w / WHISKER_COUNT;
    const baseAngle = wf * Math.PI * 2;
    // 360° color wheel: cyan on top, green right, gold bottom, rose/magenta left
    const wCol = new THREE.Color().setHSL((wf + 0.05) % 1, 0.94, 0.62);
    const wColOuter = wCol.clone().offsetHSL(0.06, 0, -0.14);

    // 2 tightly paired fine strands per whisker for glowing depth
    for (let st = 0; st < 2; st++) {
      const pts: THREE.Vector3[] = [];
      const segs = 14;
      const len = 14 + (w % 5) * 3.8 + st * 2.2;
      for (let k = 0; k <= segs; k++) {
        const u = k / segs;
        const r = innerRingR * 0.52 + u * (innerRingR * 0.62 + len);
        // Sweeping clockwise turbine curvature
        const ang = baseAngle + Math.pow(u, 1.35) * 0.42 + st * 0.014;
        const y = Math.sin(u * Math.PI) * (st === 0 ? 1.8 : -1.4);
        pts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
      }
      helixBuilder.addPolyline(
        pts,
        (u, out) => out.copy(wCol).lerp(wColOuter, u),
        (u) => (st === 0 ? 0.56 : 0.3) * Math.sin(u * Math.PI) * (1 - u * 0.25),
        wf
      );
    }
  }
  helixGroup.add(helixBuilder.build(helixMat));

  // =========================================================================
  // 3. BOLD WHITE-IRIDESCENT SPIRAL SPINE + PRIME-GAP ARCHES + S-WAVE BRIDGES
  // =========================================================================
  const archMat = createFilamentMaterial({ opacity: 0.96, shimmer: 0.12 });
  materials.push(archMat);
  const archBuilder = new FilamentBuilder();

  // A) Delicate multi-strand prime-gap arches on the inner turns (Primes 2 -> ~1,400)
  const ARCH_LIMIT = Math.min(220, placedPrimes.length - 1);
  for (let i = 0; i < ARCH_LIMIT; i++) {
    const a = placedPrimes[i];
    const b = placedPrimes[i + 1];
    const gap = b.record.value - a.record.value;
    const strands = i < 45 ? 7 : i < 110 ? 5 : 3;
    const alphaMult = i < 45 ? 0.62 : i < 110 ? 0.38 : 0.2;
    const hScale = i < 45 ? 0.92 : 0.48;
    addFeatheredArch(archBuilder, a.position, b.position, gap, getPrimeColorHex(a.record.value), strands, hScale, alphaMult);
  }

  // B) BOLD HIGH-CONTRAST LUMINOUS SPIRAL SPINE (turns 0.35 -> 15.6)
  // 5 closely braided additive curves: incandescent white-gold core + vibrant chromatic cyan/magenta/gold borders!
  const MAX_MAIN_TURNS = 15.6;
  const MAIN_STEPS = 2400;
  const braidSpecs = [
    { rOff: -0.011, yOff: -0.18, hueShift: 0.0, sat: 0.96, light: 0.62, alpha: 0.52 },
    { rOff: -0.0045, yOff: -0.06, hueShift: 0.14, sat: 0.48, light: 0.86, alpha: 0.82 },
    { rOff: 0.0, yOff: 0.0, hueShift: 0.06, sat: 0.15, light: 0.98, alpha: 0.98 }, // Crisp white-hot core!
    { rOff: 0.0045, yOff: 0.06, hueShift: 0.26, sat: 0.55, light: 0.84, alpha: 0.82 },
    { rOff: 0.011, yOff: 0.18, hueShift: 0.44, sat: 0.96, light: 0.62, alpha: 0.52 }
  ];

  for (let bIdx = 0; bIdx < braidSpecs.length; bIdx++) {
    const spec = braidSpecs[bIdx];
    const bPts: THREE.Vector3[] = [];
    for (let k = 0; k <= MAIN_STEPS; k++) {
      const f = k / MAIN_STEPS;
      const turn = 0.35 + f * (MAX_MAIN_TURNS - 0.35);
      const p = spiralPositionAtTurn(turn);
      const rScale = 1.0 + spec.rOff;
      p.x *= rScale;
      p.z *= rScale;
      p.y = spec.yOff + Math.sin(turn * Math.PI * 5 + bIdx * 1.3) * 0.22;
      bPts.push(p);
    }
    archBuilder.addPolyline(
      bPts,
      (u, out) => {
        const hue = (0.48 + u * 6.4 + spec.hueShift) % 1;
        out.setHSL(hue, spec.sat, spec.light);
      },
      (u) => spec.alpha * (1.0 - Math.pow(u, 4.5) * 0.55),
      bIdx * 0.2
    );
  }

  // C) SCALLOPED RAINBOW PRIME-GAP WAVE TEETH ALONG INNER & MID SPIRAL TURNS (turns 1.6 -> 8.8)
  // Matches the rhythmic triangular/sinusoidal wave-crest fans marching along inner spiral arms (step_156_shot_5.png!)
  const SCALLOP_COUNT = 165;
  for (let i = 0; i < SCALLOP_COUNT; i++) {
    const f = i / (SCALLOP_COUNT - 1);
    const turnStart = 1.6 + f * 7.2;
    const samplePrime = catalog[(i * 23 + 35) % catalog.length];
    const gap = Math.min(samplePrime.gapNext, 26);
    const turnSpan = 0.055 + (gap / 26) * 0.085;
    const hue = (turnStart * 0.52 + (samplePrime.mod30 / 30) * 0.22) % 1;

    const strands = 7;
    for (let s = 0; s < strands; s++) {
      const sf = s / (strands - 1);
      const pts: THREE.Vector3[] = [];
      const segs = 14;
      const rA = spiralTurnToRadius(turnStart);
      const rNext = spiralTurnToRadius(turnStart + 1.0);
      const radialAmp = (rNext - rA) * (0.28 + (gap / 26) * 0.36) * (0.42 + sf * 0.72);
      const yLift = (sf - 0.5) * (rNext - rA) * 0.24;

      for (let k = 0; k <= segs; k++) {
        const u = k / segs;
        const tCur = turnStart + u * turnSpan;
        const theta = tCur * Math.PI * 2 + Math.sin(u * Math.PI * 2) * 0.05 * sf;
        // Crisp scalloped wave peak with slight asymmetric lean
        const peak = Math.pow(Math.sin(u * Math.PI), 0.9) * (1.0 + 0.22 * Math.sin(u * Math.PI * 2));
        const r = spiralTurnToRadius(tCur) + radialAmp * peak;
        const y = peak * yLift;
        pts.push(new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r));
      }

      const alpha = (0.46 - sf * 0.22) * (0.85 + 0.15 * (1 - f));
      archBuilder.addPolyline(
        pts,
        (u, out) => spectralColor(hue + u * 0.08 + sf * 0.04, out),
        (u) => alpha * (0.2 + 0.8 * Math.sin(u * Math.PI)),
        i * 0.08
      );
    }
  }

  // D) THE ICONIC INTER-TURN S-CURVE / GULL-WING SILK-RIBBON WAVE BRIDGES (turns 8.2 -> 14.8)!
  // Literally matches the dramatic multi-strand S-waves circled in the user's screenshot!
  // ~7 sculpted 10-strand silk-ribbon bridges per full turn, spanning smoothly from turn k across the void to turn k+1!
  const OUTER_TURNS_START = 8.2;
  const OUTER_TURNS_END = 14.7;
  const BRIDGES_PER_TURN = 7;
  const totalBridges = Math.round((OUTER_TURNS_END - OUTER_TURNS_START) * BRIDGES_PER_TURN);

  for (let b = 0; b < totalBridges; b++) {
    const f = b / Math.max(1, totalBridges - 1);
    // Slight golden-ratio angular jitter so bridges spiral organically instead of lining up in rigid spokes!
    const turnPos = OUTER_TURNS_START + b / BRIDGES_PER_TURN + Math.sin(b * 1.618) * 0.032;
    const samplePrime = catalog[(b * 41 + 120) % catalog.length];
    const gapIntensity = THREE.MathUtils.clamp(samplePrime.gapNext / 24, 0.25, 1.0);
    // Warm amber/coral, emerald green, cyan, and gold matching the source video's outer bridges
    const bridgeHue = (0.04 + (b % 7) * 0.135 + f * 0.28) % 1;
    const reachFull = turnPos <= 14.1;
    const alphaScale = turnPos > 14.1 ? 0.44 : 0.62;

    addInterTurnSWaveRibbon(archBuilder, turnPos, bridgeHue, 10, gapIntensity, alphaScale, reachFull);
  }

  archesGroup.add(archBuilder.build(archMat));

  // =========================================================================
  // 4. HISTORICAL RECORD MERSENNE SCULPTURES (M521 -> M82589933 -> M136279841)
  // =========================================================================
  const recordMat = createFilamentMaterial({ opacity: 0.78, shimmer: 0.1 });
  materials.push(recordMat);
  const recordLineBuilder = new FilamentBuilder();

  const recordPtsPos: number[] = [];
  const recordPtsCol: number[] = [];
  const recordPtsSize: number[] = [];
  const recordPtsPhase: number[] = [];
  const recordPtsAlpha: number[] = [];

  let torusCenter = new THREE.Vector3();
  let monolithBase = new THREE.Vector3();
  const MONOLITH_HEIGHT = 86;

  for (const ms of MILESTONE_PRIMES) {
    const anchor = spiralPositionAtTurn(ms.spiralTurn);

    if (ms.sculpture === 'bloom') {
      const scale = 2.6 + Math.log10(Math.max(10, ms.digits)) * 1.45;
      const rings = 14;
      const hueBase = (ms.spiralTurn * 0.24) % 1;

      for (let r = 0; r < rings; r++) {
        const rf = r / rings;
        const pts: THREE.Vector3[] = [];
        const segs = 40;
        for (let k = 0; k <= segs; k++) {
          const a = (k / segs) * Math.PI * 2;
          const R = scale * (0.72 + 0.25 * Math.cos(3 * a + rf * Math.PI * 2));
          const tube = scale * 0.34;
          const phi = rf * Math.PI * 2;
          const lx = (R + tube * Math.cos(phi)) * Math.cos(a);
          const lz = (R + tube * Math.cos(phi)) * Math.sin(a);
          const ly = tube * Math.sin(phi) + scale * 0.55;
          pts.push(new THREE.Vector3(anchor.x + lx, anchor.y + ly, anchor.z + lz));
        }
        recordLineBuilder.addPolyline(
          pts,
          (u, out) => spectralColor(hueBase + u * 0.28 + rf * 0.15, out),
          () => 0.44,
          rf
        );
      }

      const ptCount = Math.min(700, Math.max(55, Math.round(ms.digits / 1000)));
      for (let p = 0; p < ptCount; p++) {
        const pf = p / ptCount;
        const a = pf * Math.PI * 16;
        const phi = pf * Math.PI * 6;
        const R = scale * 0.85;
        const tube = scale * 0.32;
        const lx = (R + tube * Math.cos(phi)) * Math.cos(a);
        const lz = (R + tube * Math.cos(phi)) * Math.sin(a);
        const ly = tube * Math.sin(phi) + scale * 0.55;
        recordPtsPos.push(anchor.x + lx, anchor.y + ly, anchor.z + lz);
        tmpColor.setHSL((0.12 + pf * 0.16) % 1, 0.95, 0.64);
        recordPtsCol.push(tmpColor.r, tmpColor.g, tmpColor.b);
        recordPtsSize.push(0.65);
        recordPtsPhase.push(p * 0.21);
        recordPtsAlpha.push(0.46);
      }

      placedMilestones.push({
        milestone: ms,
        position: anchor.clone().add(new THREE.Vector3(0, scale * 0.65, 0)),
        lookTarget: anchor.clone().add(new THREE.Vector3(0, scale * 0.55, 0))
      });
    } else if (ms.sculpture === 'torus') {
      torusCenter = anchor.clone().add(new THREE.Vector3(0, 12.0, 0));
      const majorR = 16.5;
      const minorR = 7.2;

      const ribCount = 36;
      for (let r = 0; r < ribCount; r++) {
        const rf = r / ribCount;
        const pts: THREE.Vector3[] = [];
        const segs = 72;
        for (let k = 0; k <= segs; k++) {
          const u = (k / segs) * Math.PI * 2;
          const v = rf * Math.PI * 2 + u * 2.0;
          const pinch = 1.0 + 0.24 * Math.sin(3 * u);
          const rad = majorR * pinch + minorR * Math.cos(v);
          const lx = rad * Math.cos(u);
          const lz = rad * Math.sin(u);
          const ly = minorR * Math.sin(v) * 1.15 + Math.sin(2 * u) * 3.0;
          pts.push(new THREE.Vector3(torusCenter.x + lx, torusCenter.y + ly, torusCenter.z + lz));
        }
        recordLineBuilder.addPolyline(
          pts,
          (u, out) => {
            const hue = (0.47 + rf * 0.36 + u * 0.14) % 1;
            out.setHSL(hue, 0.92, 0.58);
          },
          () => 0.38,
          rf
        );
      }

      const TORUS_POINTS = 24862;
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      for (let p = 0; p < TORUS_POINTS; p++) {
        const pf = p / TORUS_POINTS;
        const u = (p * goldenAngle) % (Math.PI * 2);
        const v = pf * Math.PI * 2 * 13 + u * 2.0;
        const pinch = 1.0 + 0.24 * Math.sin(3 * u);
        const rad = majorR * pinch + minorR * Math.cos(v);
        const lx = rad * Math.cos(u);
        const lz = rad * Math.sin(u);
        const ly = minorR * Math.sin(v) * 1.15 + Math.sin(2 * u) * 3.0;
        recordPtsPos.push(torusCenter.x + lx, torusCenter.y + ly, torusCenter.z + lz);
        const hue = (0.47 + pf * 0.44) % 1;
        tmpColor.setHSL(hue, 0.96, 0.56);
        recordPtsCol.push(tmpColor.r, tmpColor.g, tmpColor.b);
        recordPtsSize.push(0.45);
        recordPtsPhase.push(p * 0.05);
        recordPtsAlpha.push(0.32);
      }

      placedMilestones.push({
        milestone: ms,
        position: torusCenter.clone(),
        lookTarget: torusCenter.clone()
      });
    } else if (ms.sculpture === 'monolith') {
      monolithBase = anchor.clone();
      const BASE_RADIUS = 19.5;
      const MONOLITH_POINTS = 41024;

      const goldenStep = 2.399963229728653;
      for (let p = 0; p < MONOLITH_POINTS; p++) {
        const v = p / (MONOLITH_POINTS - 1);
        const theta = p * goldenStep;

        const waist = 0.56 + 0.54 * Math.pow(2 * v - 1, 2);
        const undulation = 1.0 + 0.095 * Math.sin(3 * theta + v * 5.2) + 0.04 * Math.cos(2 * theta - v * 7.0);
        const r = BASE_RADIUS * waist * undulation;
        const lx = Math.cos(theta) * r;
        const lz = Math.sin(theta) * r;
        const ly = v * MONOLITH_HEIGHT;

        recordPtsPos.push(monolithBase.x + lx, monolithBase.y + ly, monolithBase.z + lz);
        const hue = (0.52 - v * 0.72 + Math.cos(theta) * 0.16 + 2.0) % 1;
        const light = 0.56 + 0.09 * Math.sin(v * Math.PI);
        tmpColor.setHSL(hue, 0.98, light);
        recordPtsCol.push(tmpColor.r, tmpColor.g, tmpColor.b);
        recordPtsSize.push(0.76);
        recordPtsPhase.push(v * 12.0 + theta);
        recordPtsAlpha.push(0.84);
      }

      const sliceLevels = [0.06, 0.15, 0.28, 0.48];
      for (let sl = 0; sl < sliceLevels.length; sl++) {
        const lv = sliceLevels[sl];
        const yBase = monolithBase.y + lv * MONOLITH_HEIGHT;
        for (let strand = 0; strand < 4; strand++) {
          const pts: THREE.Vector3[] = [];
          const segs = 90;
          const R = BASE_RADIUS * (1.26 + strand * 0.22 + sl * 0.08);
          for (let k = 0; k <= segs; k++) {
            const u = k / segs;
            const a = u * Math.PI * 2;
            const wave = Math.sin(a * 3 + strand * 0.9 + sl) * 1.9;
            pts.push(
              new THREE.Vector3(
                monolithBase.x + Math.cos(a) * (R + Math.cos(a * 2) * 3.4),
                yBase + wave + (strand - 1.5) * 0.75,
                monolithBase.z + Math.sin(a) * (R + Math.sin(a * 2) * 3.4)
              )
            );
          }
          recordLineBuilder.addPolyline(
            pts,
            (u, out) => spectralColor(u + sl * 0.22 + strand * 0.05, out),
            () => 0.48 - strand * 0.07,
            sl * 0.25
          );
        }
      }

      const chunks = getMonolithDigitChunks();
      for (let c = 0; c < chunks.length; c++) {
        const v = 0.14 + (c / chunks.length) * 0.74;
        const theta = -Math.PI * 0.65 + (c % 2 === 0 ? -0.45 : 0.45) + c * 0.58;
        const waist = 0.56 + 0.54 * Math.pow(2 * v - 1, 2);
        const r = BASE_RADIUS * waist * 1.09;
        monolithChunks.push({
          text: chunks[c],
          position: new THREE.Vector3(
            monolithBase.x + Math.cos(theta) * r,
            monolithBase.y + v * MONOLITH_HEIGHT,
            monolithBase.z + Math.sin(theta) * r
          )
        });
      }

      placedMilestones.push({
        milestone: ms,
        position: monolithBase.clone().add(new THREE.Vector3(0, MONOLITH_HEIGHT * 0.5, 0)),
        lookTarget: monolithBase.clone().add(new THREE.Vector3(0, MONOLITH_HEIGHT * 0.46, 0))
      });
    }
  }

  recordsGroup.add(recordLineBuilder.build(recordMat));

  const recordPointMat = createGlowPointMaterial({
    sizeScale: 0.94,
    opacity: 0.92,
    pulseStrength: 0.05,
    whiteCore: 0.08,
    maxPointSize: 5.5
  });
  materials.push(recordPointMat);
  const recordPtGeom = new THREE.BufferGeometry();
  recordPtGeom.setAttribute('position', new THREE.Float32BufferAttribute(recordPtsPos, 3));
  recordPtGeom.setAttribute('aColor', new THREE.Float32BufferAttribute(recordPtsCol, 3));
  recordPtGeom.setAttribute('aSize', new THREE.Float32BufferAttribute(recordPtsSize, 1));
  recordPtGeom.setAttribute('aPhase', new THREE.Float32BufferAttribute(recordPtsPhase, 1));
  recordPtGeom.setAttribute('aAlpha', new THREE.Float32BufferAttribute(recordPtsAlpha, 1));
  recordsGroup.add(new THREE.Points(recordPtGeom, recordPointMat));

  // =========================================================================
  // 5. OUTER VORTEX: TRANSLUCENT TANGENTIAL WAVE-SHEET FANS + COSMIC STREAMLINES
  // =========================================================================
  const vortexMat = createFilamentMaterial({ opacity: 0.78, shimmer: 0.1 });
  materials.push(vortexMat);
  const vortexBuilder = new FilamentBuilder();

  // Translucent curved wave-sheet fans radiating softly across the outer rings (matching step_71_shot_6.png!)
  const FAN_GROUPS = 12;
  for (let fg = 0; fg < FAN_GROUPS; fg++) {
    const fgf = fg / FAN_GROUPS;
    const baseAngle = fgf * Math.PI * 2;
    const hue = (fgf + 0.08) % 1;
    const fanStrands = 7;
    for (let s = 0; s < fanStrands; s++) {
      const sf = s / (fanStrands - 1);
      const pts: THREE.Vector3[] = [];
      const segs = 46;
      for (let k = 0; k <= segs; k++) {
        const u = k / segs;
        const r = 68 + Math.pow(u, 1.45) * 440;
        const ang = baseAngle + u * 1.45 + Math.sin(u * Math.PI * 2.5 + sf * 1.2) * (0.14 + sf * 0.08) + (sf - 0.5) * 0.16;
        const y = Math.sin(u * Math.PI) * (sf - 0.5) * 14.0 - u * 6.0;
        pts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
      }
      vortexBuilder.addPolyline(
        pts,
        (u, out) => out.setHSL((hue + u * 0.12 + sf * 0.04) % 1, 0.9, 0.56),
        (u) => Math.sin(u * Math.PI) * (0.26 - sf * 0.1),
        fgf + sf * 0.1
      );
    }
  }

  // Sweeping boundless outer streamlines
  const ARM_COUNT = 32;
  for (let arm = 0; arm < ARM_COUNT; arm++) {
    const af = arm / ARM_COUNT;
    const baseAngle = af * Math.PI * 2;
    const pts: THREE.Vector3[] = [];
    const segs = 110;
    for (let k = 0; k <= segs; k++) {
      const u = k / segs;
      const r = 160 * Math.pow(7.2, u);
      const angle = baseAngle + u * Math.PI * 3.4;
      const ripple = Math.sin(u * Math.PI * 4 + arm * 0.7) * 2.2;
      pts.push(new THREE.Vector3(Math.cos(angle) * r, ripple - u * 10.0, Math.sin(angle) * r));
    }
    vortexBuilder.addPolyline(
      pts,
      (u, out) => spectralColor(af + u * 0.22, out),
      (u) => Math.sin(u * Math.PI) * 0.26,
      af
    );
  }
  vortexGroup.add(vortexBuilder.build(vortexMat));

  // Deep cosmic background dust
  const dustCount = 1200;
  const dustPos: number[] = [];
  const dustCol: number[] = [];
  const dustSize: number[] = [];
  const dustPhase: number[] = [];
  const dustAlpha: number[] = [];
  for (let i = 0; i < dustCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 40 + Math.pow(Math.random(), 0.72) * 1100;
    const y = (Math.random() - 0.5) * 320;
    dustPos.push(Math.cos(a) * r, y, Math.sin(a) * r);
    spectralColor(a / (Math.PI * 2), tmpColor);
    dustCol.push(tmpColor.r * 0.52, tmpColor.g * 0.52, tmpColor.b * 0.52);
    dustSize.push(0.42 + Math.random() * 0.58);
    dustPhase.push(Math.random() * Math.PI * 2);
    dustAlpha.push(0.4);
  }
  const dustMat = createGlowPointMaterial({
    sizeScale: 0.7,
    opacity: 0.34,
    pulseStrength: 0.12,
    whiteCore: 0.15,
    maxPointSize: 4.0
  });
  materials.push(dustMat);
  const dustGeom = new THREE.BufferGeometry();
  dustGeom.setAttribute('position', new THREE.Float32BufferAttribute(dustPos, 3));
  dustGeom.setAttribute('aColor', new THREE.Float32BufferAttribute(dustCol, 3));
  dustGeom.setAttribute('aSize', new THREE.Float32BufferAttribute(dustSize, 1));
  dustGeom.setAttribute('aPhase', new THREE.Float32BufferAttribute(dustPhase, 1));
  dustGeom.setAttribute('aAlpha', new THREE.Float32BufferAttribute(dustAlpha, 1));
  vortexGroup.add(new THREE.Points(dustGeom, dustMat));

  // Precision selection reticle ring
  const ringGeom = new THREE.RingGeometry(0.82, 0.92, 64);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.7,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const highlightRing = new THREE.Mesh(ringGeom, ringMat);
  highlightRing.visible = false;
  root.add(highlightRing);

  const focusArchMat = createFilamentMaterial({ opacity: 0.96, shimmer: 0.14 });
  const dynPtMat = createGlowPointMaterial({
    sizeScale: 1.25,
    opacity: 1.0,
    pulseStrength: 0.1,
    whiteCore: 0.65,
    maxPointSize: 22.0
  });
  materials.push(focusArchMat, dynPtMat);

  function disposeGroupChildren(grp: THREE.Group): void {
    while (grp.children.length > 0) {
      const child = grp.children[0];
      grp.remove(child);
      if ('geometry' in child && child.geometry instanceof THREE.BufferGeometry) {
        child.geometry.dispose();
      }
    }
  }

  function setFocusGapBridge(
    centerPos: THREE.Vector3,
    prevPos: THREE.Vector3 | null,
    nextPos: THREE.Vector3 | null,
    colorHex: string,
    gapPrev: number,
    gapNext: number
  ): void {
    disposeGroupChildren(focusBridgeGroup);
    const builder = new FilamentBuilder();
    if (prevPos) {
      addFeatheredArch(builder, prevPos, centerPos, gapPrev, colorHex, 7, 0.9, 0.72);
    }
    if (nextPos) {
      addFeatheredArch(builder, centerPos, nextPos, gapNext, colorHex, 7, 0.9, 0.72);
    }
    if (builder.positions.length > 0) {
      focusBridgeGroup.add(builder.build(focusArchMat));
    }
  }

  function clearDynamicPrimeCluster(): void {
    disposeGroupChildren(dynamicGroup);
    disposeGroupChildren(focusBridgeGroup);
    dynamicLabels.length = 0;
  }

  function showDynamicPrimeCluster(record: PrimeRecord): THREE.Vector3 {
    clearDynamicPrimeCluster();
    const pBig = record.bigValue ?? BigInt(record.value);
    const { position: centerPos, turn } = primeValueToSpiralPos(pBig);

    const pAhead = spiralPositionAtTurn(turn + 0.004);
    const tangent = pAhead.sub(spiralPositionAtTurn(turn)).normalize();

    const prevDist = 2.0 + Math.log2(Math.max(2, record.gapPrev)) * 1.15;
    const nextDist = 2.0 + Math.log2(Math.max(2, record.gapNext)) * 1.15;

    const prevPos = centerPos.clone().addScaledVector(tangent, -prevDist);
    const nextPos = centerPos.clone().addScaledVector(tangent, nextDist);

    const colCenter = new THREE.Color(getPrimeColorHex(pBig));
    const colPrev = new THREE.Color('#38f9d7');
    const colNext = new THREE.Color('#ffd166');

    const ptsGeom = new THREE.BufferGeometry();
    ptsGeom.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          prevPos.x, prevPos.y, prevPos.z,
          centerPos.x, centerPos.y, centerPos.z,
          nextPos.x, nextPos.y, nextPos.z
        ],
        3
      )
    );
    ptsGeom.setAttribute(
      'aColor',
      new THREE.Float32BufferAttribute(
        [
          colPrev.r, colPrev.g, colPrev.b,
          colCenter.r, colCenter.g, colCenter.b,
          colNext.r, colNext.g, colNext.b
        ],
        3
      )
    );
    ptsGeom.setAttribute('aSize', new THREE.Float32BufferAttribute([1.15, 2.05, 1.15], 1));
    ptsGeom.setAttribute('aPhase', new THREE.Float32BufferAttribute([0, 1.5, 3.0], 1));
    ptsGeom.setAttribute('aAlpha', new THREE.Float32BufferAttribute([0.9, 1.0, 0.9], 1));
    dynamicGroup.add(new THREE.Points(ptsGeom, dynPtMat));

    setFocusGapBridge(centerPos, prevPos, nextPos, getPrimeColorHex(pBig), record.gapPrev, record.gapNext);

    const pText = pBig.toLocaleString();
    dynamicLabels.push({ text: pText, position: centerPos.clone(), special: true });
    if (record.prevPrimeText) {
      dynamicLabels.push({ text: record.prevPrimeText, position: prevPos.clone() });
    }
    if (record.nextPrimeText) {
      dynamicLabels.push({ text: record.nextPrimeText, position: nextPos.clone() });
    }

    return centerPos;
  }

  return {
    root,
    layers: {
      arches: archesGroup,
      helix: helixGroup,
      records: recordsGroup,
      vortex: vortexGroup
    },
    placedPrimes,
    placedMilestones,
    monolithChunks,
    dynamicLabels,
    monolithBase,
    monolithHeight: MONOLITH_HEIGHT,
    torusCenter,
    materials,
    highlightRing,
    spiralPositionAtTurn,
    primeValueToSpiralPos,
    setFocusGapBridge,
    showDynamicPrimeCluster,
    clearDynamicPrimeCluster,
    dispose: () => {
      root.traverse((obj) => {
        if ('geometry' in obj && obj.geometry instanceof THREE.BufferGeometry) {
          obj.geometry.dispose();
        }
        if ('material' in obj && obj.material instanceof THREE.Material) {
          obj.material.dispose();
        }
      });
    }
  };
}
