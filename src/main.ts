import './styles.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import {
  MILESTONE_PRIMES,
  MilestonePrime,
  PrimeRecord,
  buildDynamicPrimeRecord,
  buildOuterDecadePrimes,
  buildPrimeCatalog,
  factorizeBigInt,
  findNextPrimeBigInt,
  findPrevPrimeBigInt,
  getPrimeColorHex,
  isPrimeBigInt
} from './math/primes';
import { PlacedMilestone, PlacedPrime, buildPrimeUniverse } from './scene/PrimeUniverse';
import { PrimeTraveler } from './scene/PrimeTraveler';
import { CameraRig, getResponsiveFov } from './scene/CameraRig';
import { LabelOverlay } from './ui/LabelOverlay';
import { TickTockAudio } from './audio/TickTockAudio';

// ============================================================================
// 1. DEVICE DETECTION, PRIME CATALOG & MOBILE-SAFE WEBGL PIPELINE
// ============================================================================
const isTouchDevice =
  window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window || navigator.maxTouchPoints > 0;
const isMobileViewport = (): boolean => window.innerWidth <= 768 || isTouchDevice;

const baseCatalog = buildPrimeCatalog(500000);
const outerDecadePrimes = buildOuterDecadePrimes();
const catalog = [...baseCatalog, ...outerDecadePrimes];
const primeByValue = new Map<number, number>();
baseCatalog.forEach((rec, idx) => primeByValue.set(rec.value, idx));

const canvasRoot = document.getElementById('canvas-root')!;
const labelRoot = document.getElementById('label-layer')!;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

const initW = window.innerWidth;
const initH = window.innerHeight;
const initAspect = initW / Math.max(1, initH);

const camera = new THREE.PerspectiveCamera(getResponsiveFov(initAspect), initAspect, 0.1, 3600);

const getTargetPixelRatio = (): number => Math.min(window.devicePixelRatio || 1, isMobileViewport() ? 1.5 : 2);

const renderer = new THREE.WebGLRenderer({
  antialias: !isTouchDevice,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(getTargetPixelRatio());
renderer.setSize(initW, initH);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
canvasRoot.appendChild(renderer.domElement);

const bloomScale = isMobileViewport() ? 0.5 : 1.0;
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(Math.max(1, Math.floor(initW * bloomScale)), Math.max(1, Math.floor(initH * bloomScale))),
  0.25,
  0.35,
  0.28
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

// Graceful WebGL context recovery on mobile Safari / Android Chrome memory pressure
let contextLost = false;
renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
});
renderer.domElement.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  handleResize();
});

const universe = buildPrimeUniverse(catalog);
scene.add(universe.root);

const traveler = new PrimeTraveler();
scene.add(traveler.group);

const cameraRig = new CameraRig(initAspect);
const labels = new LabelOverlay(labelRoot, isTouchDevice ? 48 : 76);
const audio = new TickTockAudio();

// Sync shader pixel ratio immediately for mobile
const initialPr = getTargetPixelRatio();
traveler.setPixelRatio(initialPr);
for (const mat of universe.materials) {
  if (mat.uniforms.uPixelRatio) mat.uniforms.uPixelRatio.value = initialPr;
}

// ============================================================================
// 2. DOM REFERENCES & STATE
// ============================================================================
const elHudScale = document.getElementById('hud-scale')!;
const elHudZoom = document.getElementById('hud-zoom')!;

const btnTravel = document.getElementById('btn-travel') as HTMLButtonElement;
const elTravelLabel = document.getElementById('travel-label')!;
const iconTravelPlay = document.getElementById('icon-travel-play')!;
const iconTravelStop = document.getElementById('icon-travel-stop')!;
const elTravelerTag = document.getElementById('traveler-tag')!;

const btnAudio = document.getElementById('btn-audio') as HTMLButtonElement;
const iconMuted = document.getElementById('icon-muted')!;
const iconSound = document.getElementById('icon-sound')!;
const btnLayers = document.getElementById('btn-layers') as HTMLButtonElement;

const inspectorCard = document.getElementById('inspector-card')!;
const inspBadge = document.getElementById('insp-badge')!;
const inspValue = document.getElementById('insp-value')!;
const inspSubtitle = document.getElementById('insp-subtitle')!;
const inspIndex = document.getElementById('insp-index')!;
const inspMod30 = document.getElementById('insp-mod30')!;
const inspGapNext = document.getElementById('insp-gap-next')!;
const inspDigits = document.getElementById('insp-digits')!;
const inspLabel1 = document.getElementById('insp-label-1')!;
const inspLabel3 = document.getElementById('insp-label-3')!;
const inspTags = document.getElementById('insp-tags')!;
const inspNote = document.getElementById('insp-note')!;
const inspPrev = document.getElementById('insp-prev') as HTMLButtonElement;
const inspNext = document.getElementById('insp-next') as HTMLButtonElement;

const layersPanel = document.getElementById('layers-panel')!;
const searchForm = document.getElementById('search-form') as HTMLFormElement;
const searchInput = document.getElementById('prime-search') as HTMLInputElement;
const toastEl = document.getElementById('toast')!;

let selectedCatalogIdx: number | null = null;
let selectedDynamicPrime: bigint | null = null;
let toastTimer: number | null = null;

function syncTravelButton(): void {
  const on = traveler.active;
  btnTravel.classList.toggle('active', on);
  elTravelLabel.textContent = on ? 'Stop' : 'Travel';
  iconTravelPlay.classList.toggle('hidden', on);
  iconTravelStop.classList.toggle('hidden', !on);
  if (!on) {
    elTravelerTag.classList.add('hidden');
  }
}

function startTravel(): void {
  closeInspector();
  layersPanel.classList.add('hidden');
  audio.resumeIfNeeded();
  traveler.start(universe, camera.position, cameraRig.target, cameraRig.horizonRadius);
  syncTravelButton();
}

function stopTravel(): void {
  if (!traveler.active) return;
  traveler.stop();
  syncTravelButton();
}

btnTravel.addEventListener('click', () => {
  if (traveler.active) {
    stopTravel();
  } else {
    startTravel();
  }
});

function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.add('hidden'), 3600);
}

// ============================================================================
// 3. INSPECT ANY PRIME (CATALOG OR ARBITRARY BIGINT) & ZOOM RIGHT INTO IT
// ============================================================================
function renderInspectorCard(rec: PrimeRecord, badgeLabel: string, valueText: string): void {
  layersPanel.classList.add('hidden');
  inspectorCard.classList.remove('hidden');

  inspBadge.textContent = badgeLabel;
  inspValue.textContent = valueText;
  inspSubtitle.textContent =
    rec.value === 2
      ? 'The only even prime'
      : rec.tags.length > 0
      ? rec.tags[0]
      : rec.index > 0
      ? `Prime #${rec.index.toLocaleString()} in the sequence`
      : `${rec.digits.toLocaleString()}-digit prime`;

  inspLabel1.textContent = 'Prime Index π(p)';
  inspLabel3.textContent = 'Gap to Next';
  inspIndex.textContent = rec.index > 0 ? (rec.bigValue ? `~#${rec.index.toLocaleString()}` : `#${rec.index.toLocaleString()}`) : 'Live (Miller–Rabin)';
  inspMod30.textContent = rec.laneIndex >= 0 ? `${rec.mod30} (lane ${rec.laneIndex + 1}/8)` : `${rec.mod30} (base)`;
  inspGapNext.textContent = rec.nextPrimeText ? `+${rec.gapNext} (to ${rec.nextPrimeText})` : `+${rec.gapNext}`;
  inspDigits.textContent = rec.digits.toLocaleString();

  inspTags.innerHTML = '';
  for (const tag of rec.tags) {
    const chip = document.createElement('span');
    chip.className = tag.includes('Mersenne') || tag.includes('Fermat') ? 'tag-chip gold' : 'tag-chip';
    chip.textContent = tag;
    inspTags.appendChild(chip);
  }
  inspNote.textContent = rec.note;

  inspPrev.style.display = 'inline-block';
  inspNext.style.display = 'inline-block';
}

function inspectCatalogPrime(idx: number): void {
  const clamped = Math.max(0, Math.min(universe.placedPrimes.length - 1, idx));
  const pp = universe.placedPrimes[clamped];
  const rec = pp.record;

  if (rec.bigValue !== undefined) {
    inspectDynamicBigIntPrime(rec.bigValue);
    return;
  }

  selectedCatalogIdx = clamped;
  selectedDynamicPrime = null;
  universe.clearDynamicPrimeCluster();

  const prevPos = clamped > 0 ? universe.placedPrimes[clamped - 1].position : null;
  const nextPos = clamped + 1 < baseCatalog.length ? universe.placedPrimes[clamped + 1].position : null;
  universe.setFocusGapBridge(pp.position, prevPos, nextPos, getPrimeColorHex(rec.value), rec.gapPrev, rec.gapNext);

  renderInspectorCard(rec, `PRIME #${rec.index.toLocaleString()}`, rec.value.toLocaleString());

  universe.highlightRing.visible = true;
  universe.highlightRing.position.copy(pp.position);
  universe.highlightRing.scale.setScalar(rec.value < 200 ? 0.85 : 0.55);
  (universe.highlightRing.material as THREE.MeshBasicMaterial).color.set(getPrimeColorHex(rec.value));

  const mobileDistBoost = window.innerWidth <= 768 ? 1.35 : 1.0;
  const zoomDist = (rec.value < 100 ? 9.5 : rec.value < 5000 ? 7.5 : 6.2) * mobileDistBoost;
  cameraRig.flyTo(pp.position, zoomDist, 0.86);
  audio.playSelectChime(rec.mod30);
}

function inspectDynamicBigIntPrime(p: bigint): void {
  const rec = buildDynamicPrimeRecord(p);
  selectedCatalogIdx = null;
  selectedDynamicPrime = p;

  const pos = universe.showDynamicPrimeCluster(rec);
  renderInspectorCard(rec, 'LIVE COMPUTED PRIME', p.toLocaleString());

  universe.highlightRing.visible = true;
  universe.highlightRing.position.copy(pos);
  universe.highlightRing.scale.setScalar(1.05);
  (universe.highlightRing.material as THREE.MeshBasicMaterial).color.set(getPrimeColorHex(p));

  const dist = window.innerWidth <= 768 ? 15.5 : 11.5;
  cameraRig.flyTo(pos, dist, 0.86);
  audio.playSelectChime(rec.mod30);
}

function inspectMilestone(pm: PlacedMilestone): void {
  const ms: MilestonePrime = pm.milestone;
  selectedCatalogIdx = null;
  selectedDynamicPrime = null;
  universe.clearDynamicPrimeCluster();

  layersPanel.classList.add('hidden');
  inspectorCard.classList.remove('hidden');

  inspLabel1.textContent = 'Mersenne ID';
  inspLabel3.textContent = 'Discoverer';
  inspBadge.textContent = `MERSENNE RECORD · ${ms.year}`;
  inspValue.innerHTML = ms.formulaHtml;
  inspSubtitle.textContent = ms.subtitle;
  inspIndex.textContent = ms.name;
  inspMod30.textContent = ms.exponent > 2 ? '7 or 1 (mod 30)' : '3';
  inspGapNext.textContent = ms.discoverer;
  inspDigits.textContent = ms.digits.toLocaleString();

  inspTags.innerHTML = '';
  const pts = Math.max(1, Math.round(ms.digits / 1000));
  [`${ms.year} Record`, 'Mersenne Prime', `${pts.toLocaleString()} rendered pts`].forEach((t, i) => {
    const chip = document.createElement('span');
    chip.className = i < 2 ? 'tag-chip gold' : 'tag-chip';
    chip.textContent = t;
    inspTags.appendChild(chip);
  });
  inspNote.textContent = ms.note;

  inspPrev.style.display = 'none';
  inspNext.style.display = 'none';

  if (ms.sculpture === 'bloom') {
    universe.highlightRing.visible = true;
    universe.highlightRing.position.copy(pm.position);
    universe.highlightRing.scale.setScalar(6);
    (universe.highlightRing.material as THREE.MeshBasicMaterial).color.set('#ffd166');
  } else {
    universe.highlightRing.visible = false;
  }

  const mobileDistBoost = window.innerWidth <= 768 ? 1.32 : 1.0;
  const dist = (ms.sculpture === 'monolith' ? 105 : ms.sculpture === 'torus' ? 58 : 26) * mobileDistBoost;
  const phi = ms.sculpture === 'monolith' ? 1.16 : 0.96;
  cameraRig.flyTo(pm.lookTarget, dist, phi);
  audio.playSelectChime(ms.exponent % 30);
}

function closeInspector(): void {
  inspectorCard.classList.add('hidden');
  universe.highlightRing.visible = false;
  universe.clearDynamicPrimeCluster();
  selectedCatalogIdx = null;
  selectedDynamicPrime = null;
}

// ============================================================================
// 4. SEARCH ANY PRIME NUMBER & ZOOM RIGHT INTO IT
// ============================================================================
function searchAndZoomToQuery(rawQuery: string): void {
  const raw = rawQuery.trim();
  if (!raw) return;
  stopTravel();

  const upper = raw.toUpperCase().replace(/[\s,_]/g, '');

  const msMatch = universe.placedMilestones.find(
    (pm) =>
      pm.milestone.id.toUpperCase() === upper ||
      pm.milestone.formulaText.toUpperCase().replace(/[\s,−-]/g, '') === upper.replace(/[−-]/g, '') ||
      (upper.startsWith('M') && upper.slice(1) === pm.milestone.exponent.toString())
  );
  if (msMatch) {
    inspectMilestone(msMatch);
    showToast(`Zooming to ${msMatch.milestone.name}`);
    return;
  }

  const cleanedDigits = raw.replace(/[\s,_]/g, '');
  if (!/^\d+$/.test(cleanedDigits)) {
    showToast('Enter any integer (e.g. 17, 104729, 1000000007) or Mersenne ID (M136279841).');
    return;
  }

  let n: bigint;
  try {
    n = BigInt(cleanedDigits);
  } catch {
    showToast('Could not parse that number.');
    return;
  }

  if (n < 2n) {
    inspectCatalogPrime(0);
    showToast(`${n.toString()} is not prime — zoomed to 2.`);
    return;
  }

  const maxCatalogPrime = BigInt(baseCatalog[baseCatalog.length - 1].value);

  if (n <= maxCatalogPrime) {
    const numVal = Number(n);
    const exactIdx = primeByValue.get(numVal);
    if (exactIdx !== undefined) {
      inspectCatalogPrime(exactIdx);
    } else {
      const facs = factorizeBigInt(n).map((f) => f.toLocaleString()).join(' × ');
      const nextIdx = baseCatalog.findIndex((r) => r.value > numVal);
      const targetIdx = nextIdx >= 0 ? nextIdx : baseCatalog.length - 1;
      inspectCatalogPrime(targetIdx);
      showToast(`${numVal.toLocaleString()} = ${facs} → next prime ${baseCatalog[targetIdx].value.toLocaleString()}`);
    }
    return;
  }

  if (cleanedDigits.length > 36) {
    showToast('For primes over 36 digits, try Mersenne IDs like M521, M82589933, or M136279841.');
    return;
  }

  if (isPrimeBigInt(n)) {
    inspectDynamicBigIntPrime(n);
  } else {
    const nextP = findNextPrimeBigInt(n);
    inspectDynamicBigIntPrime(nextP);
    if (n < 10_000_000_000_000n) {
      const facs = factorizeBigInt(n).map((f) => f.toLocaleString()).join(' × ');
      showToast(`${n.toLocaleString()} = ${facs} → next prime ${nextP.toLocaleString()}`);
    } else {
      showToast(`${n.toLocaleString()} is composite → next prime ${nextP.toLocaleString()}`);
    }
  }
}

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  searchAndZoomToQuery(searchInput.value);
  searchInput.blur();
});

// ============================================================================
// 5. UNIFIED MULTI-POINTER GESTURE ENGINE (MOUSE + 1-FINGER ORBIT + 2-FINGER PINCH/PAN + DOUBLE-TAP)
// ============================================================================
interface TrackedPointer {
  x: number;
  y: number;
  startX: number;
  startY: number;
  button: number;
  pointerType: string;
}

const canvasEl = renderer.domElement;
const activePointers = new Map<number, TrackedPointer>();
let hadMultiTouch = false;
let pointerMoved = false;
let prevPinchDist = 0;
let prevPinchMidX = 0;
let prevPinchMidY = 0;

// Clean touch double-tap detection
let lastTapTime = 0;
let lastTapX = 0;
let lastTapY = 0;

canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());

canvasEl.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    stopTravel();
    const rect = canvasEl.getBoundingClientRect();
    const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    cameraRig.zoomAtCursor(ndcX, ndcY, e.deltaY, camera);
  },
  { passive: false }
);

function syncPinchBaseline(): void {
  const pts = Array.from(activePointers.values());
  if (pts.length >= 2) {
    prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    prevPinchMidX = (pts[0].x + pts[1].x) * 0.5;
    prevPinchMidY = (pts[0].y + pts[1].y) * 0.5;
  }
}

canvasEl.addEventListener('pointerdown', (e) => {
  // Ignore non-primary mouse buttons except right/middle pan
  if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2 && e.button !== 1) return;

  // Dismiss mobile keyboard if user taps the 3D spiral
  if (document.activeElement === searchInput) {
    searchInput.blur();
  }

  stopTravel();
  activePointers.set(e.pointerId, {
    x: e.clientX,
    y: e.clientY,
    startX: e.clientX,
    startY: e.clientY,
    button: e.button,
    pointerType: e.pointerType
  });

  try {
    canvasEl.setPointerCapture(e.pointerId);
  } catch {
    // Ignore capture errors on synthetic events
  }

  if (activePointers.size === 1) {
    hadMultiTouch = false;
    pointerMoved = false;
  } else if (activePointers.size === 2) {
    hadMultiTouch = true;
    pointerMoved = true;
    syncPinchBaseline();
  }
});

canvasEl.addEventListener('pointermove', (e) => {
  const tracked = activePointers.get(e.pointerId);
  if (!tracked) return;

  const dx = e.clientX - tracked.x;
  const dy = e.clientY - tracked.y;
  tracked.x = e.clientX;
  tracked.y = e.clientY;

  if (Math.hypot(e.clientX - tracked.startX, e.clientY - tracked.startY) > (e.pointerType === 'touch' ? 9 : 5)) {
    pointerMoved = true;
  }

  if (activePointers.size === 1) {
    // Single-pointer orbit (or right/middle/Shift drag pan on desktop)
    const isPan = tracked.pointerType === 'mouse' && (tracked.button === 2 || tracked.button === 1 || e.shiftKey);
    if (isPan) {
      cameraRig.panByScreenDelta(dx, dy, window.innerHeight, camera);
    } else {
      const yawSens = tracked.pointerType === 'touch' ? 0.0068 : 0.0055;
      const pitchSens = tracked.pointerType === 'touch' ? 0.0056 : 0.0045;
      cameraRig.orbit(-dx * yawSens, -dy * pitchSens);
    }
  } else if (activePointers.size === 2) {
    // Simultaneous 2-finger pinch-zoom toward midpoint + 2-finger pan!
    const pts = Array.from(activePointers.values());
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    const midX = (pts[0].x + pts[1].x) * 0.5;
    const midY = (pts[0].y + pts[1].y) * 0.5;

    if (prevPinchDist > 4) {
      const rect = canvasEl.getBoundingClientRect();
      const midNdcX = ((midX - rect.left) / rect.width) * 2 - 1;
      const midNdcY = -((midY - rect.top) / rect.height) * 2 + 1;
      const zoomFactor = prevPinchDist / Math.max(4, dist);
      const panDx = midX - prevPinchMidX;
      const panDy = midY - prevPinchMidY;
      cameraRig.pinchZoomAndPan(midNdcX, midNdcY, zoomFactor, panDx, panDy, window.innerHeight, camera);
    }

    prevPinchDist = dist;
    prevPinchMidX = midX;
    prevPinchMidY = midY;
  }
});

function handlePointerEnd(e: PointerEvent, cancelled: boolean): void {
  const tracked = activePointers.get(e.pointerId);
  if (!tracked) return;
  activePointers.delete(e.pointerId);

  try {
    if (canvasEl.hasPointerCapture(e.pointerId)) {
      canvasEl.releasePointerCapture(e.pointerId);
    }
  } catch {
    // Ignore
  }

  // If 1 finger remains after a 2-finger pinch, reset its baseline so there's zero camera jump!
  if (activePointers.size === 1) {
    const remaining = Array.from(activePointers.values())[0];
    remaining.startX = remaining.x;
    remaining.startY = remaining.y;
    return;
  }
  if (activePointers.size >= 2) {
    syncPinchBaseline();
    return;
  }

  // All pointers lifted — check for clean tap / click or mobile double-tap dive
  if (!cancelled && !hadMultiTouch && !pointerMoved && (tracked.pointerType !== 'mouse' || tracked.button === 0)) {
    const now = performance.now();
    const isTouchDoubleTap =
      tracked.pointerType === 'touch' &&
      now - lastTapTime < 300 &&
      Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 32;

    if (isTouchDoubleTap) {
      lastTapTime = 0;
      const rect = canvasEl.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      cameraRig.diveToCursor(ndcX, ndcY, camera);
    } else {
      lastTapTime = now;
      lastTapX = e.clientX;
      lastTapY = e.clientY;
      pickObjectAtScreenPoint(e.clientX, e.clientY, tracked.pointerType === 'touch');
    }
  }
}

canvasEl.addEventListener('pointerup', (e) => handlePointerEnd(e, false));
canvasEl.addEventListener('pointercancel', (e) => handlePointerEnd(e, true));
canvasEl.addEventListener('lostpointercapture', (e) => handlePointerEnd(e, true));

canvasEl.addEventListener('dblclick', (e) => {
  if (isTouchDevice) return; // Touch double-tap handled cleanly above
  stopTravel();
  const rect = canvasEl.getBoundingClientRect();
  const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  cameraRig.diveToCursor(ndcX, ndcY, camera);
});

function pickObjectAtScreenPoint(clientX: number, clientY: number, isTouch: boolean): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const proj = new THREE.Vector3();

  let bestMilestone: PlacedMilestone | null = null;
  let bestMsDist = isTouch ? 48 : 36;
  for (const pm of universe.placedMilestones) {
    proj.copy(pm.position).project(camera);
    if (proj.z < -1 || proj.z > 1) continue;
    const sx = (proj.x * 0.5 + 0.5) * w;
    const sy = (-proj.y * 0.5 + 0.5) * h;
    const pxDist = Math.hypot(sx - clientX, sy - clientY);
    if (pxDist < bestMsDist) {
      bestMsDist = pxDist;
      bestMilestone = pm;
    }
  }

  let bestPrime: { idx: number; pxDist: number; worldDist: number } | null = null;
  const primePickRadius = isTouch ? 36 : 22;
  if (cameraRig.radius < 220) {
    const camPos = camera.position;
    for (let i = 0; i < universe.placedPrimes.length; i++) {
      const pp: PlacedPrime = universe.placedPrimes[i];
      const worldDist = camPos.distanceTo(pp.position);
      if (worldDist > 125) continue;
      proj.copy(pp.position).project(camera);
      if (proj.z < -1 || proj.z > 1) continue;
      const sx = (proj.x * 0.5 + 0.5) * w;
      const sy = (-proj.y * 0.5 + 0.5) * h;
      const pxDist = Math.hypot(sx - clientX, sy - clientY);
      if (pxDist < primePickRadius) {
        if (
          !bestPrime ||
          pxDist < bestPrime.pxDist - 2.5 ||
          (Math.abs(pxDist - bestPrime.pxDist) <= 2.5 && worldDist < bestPrime.worldDist)
        ) {
          bestPrime = { idx: i, pxDist, worldDist };
        }
      }
    }
  }

  if (bestPrime && (!bestMilestone || bestPrime.pxDist < bestMsDist * 0.72)) {
    inspectCatalogPrime(bestPrime.idx);
  } else if (bestMilestone) {
    inspectMilestone(bestMilestone);
  }
}

const pressedKeys = new Set<string>();
window.addEventListener('keydown', (e) => {
  if (document.activeElement === searchInput) return;
  const k = e.key.toLowerCase();
  if (e.code === 'Space') {
    e.preventDefault();
    if (traveler.active) stopTravel();
    else startTravel();
  } else if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
    stopTravel();
    pressedKeys.add(k);
  } else if (k === 'h' || k === 'r') {
    stopTravel();
    closeInspector();
    cameraRig.resetToInfiniteHorizon();
  } else if (k === '=' || k === '+') {
    stopTravel();
    cameraRig.zoomByFactor(0.76);
  } else if (k === '-' || k === '_') {
    stopTravel();
    cameraRig.zoomByFactor(1.32);
  } else if (k === 'm') {
    toggleAudioUI();
  } else if (k === '/') {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
  } else if (e.key === 'Escape') {
    stopTravel();
    closeInspector();
    layersPanel.classList.add('hidden');
  }
});

window.addEventListener('keyup', (e) => {
  pressedKeys.delete(e.key.toLowerCase());
});

// ============================================================================
// 6. HUD BUTTONS, AUDIO UNLOCK & RESPONSIVE RESIZE
// ============================================================================
document.getElementById('btn-zoom-in')!.addEventListener('click', () => {
  stopTravel();
  cameraRig.zoomByFactor(0.68);
});
document.getElementById('btn-zoom-out')!.addEventListener('click', () => {
  stopTravel();
  cameraRig.zoomByFactor(1.45);
});
document.getElementById('btn-zoom-reset')!.addEventListener('click', () => {
  stopTravel();
  closeInspector();
  cameraRig.resetToInfiniteHorizon();
});

function toggleAudioUI(): void {
  const on = audio.toggle();
  btnAudio.classList.toggle('active', on);
  iconMuted.classList.toggle('hidden', on);
  iconSound.classList.toggle('hidden', !on);
}
btnAudio.addEventListener('click', toggleAudioUI);

// Enable ambient audio by default; unlock cleanly on first gesture including iOS Safari touchend
audio.enable();
const unlockAudioOnce = (): void => {
  audio.resumeIfNeeded();
};
window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
window.addEventListener('touchstart', unlockAudioOnce, { passive: true });
window.addEventListener('touchend', unlockAudioOnce, { passive: true });
window.addEventListener('wheel', unlockAudioOnce, { passive: true });
window.addEventListener('keydown', unlockAudioOnce, { passive: true });

btnLayers.addEventListener('click', () => {
  inspectorCard.classList.add('hidden');
  layersPanel.classList.toggle('hidden');
});
document.getElementById('layers-close')!.addEventListener('click', () => layersPanel.classList.add('hidden'));

document.getElementById('insp-close')!.addEventListener('click', closeInspector);

inspPrev.addEventListener('click', () => {
  if (selectedCatalogIdx !== null && selectedCatalogIdx > 0) {
    inspectCatalogPrime(selectedCatalogIdx - 1);
  } else if (selectedDynamicPrime !== null && selectedDynamicPrime > 2n) {
    const prevP = findPrevPrimeBigInt(selectedDynamicPrime);
    if (prevP <= BigInt(baseCatalog[baseCatalog.length - 1].value)) {
      const idx = primeByValue.get(Number(prevP));
      if (idx !== undefined) inspectCatalogPrime(idx);
    } else {
      inspectDynamicBigIntPrime(prevP);
    }
  }
});

inspNext.addEventListener('click', () => {
  if (selectedCatalogIdx !== null) {
    if (selectedCatalogIdx + 1 < baseCatalog.length) {
      inspectCatalogPrime(selectedCatalogIdx + 1);
    } else {
      const nextP = findNextPrimeBigInt(BigInt(baseCatalog[selectedCatalogIdx].value));
      inspectDynamicBigIntPrime(nextP);
    }
  } else if (selectedDynamicPrime !== null) {
    inspectDynamicBigIntPrime(findNextPrimeBigInt(selectedDynamicPrime));
  }
});

(document.getElementById('toggle-arches') as HTMLInputElement).addEventListener('change', (e) => {
  universe.layers.arches.visible = (e.target as HTMLInputElement).checked;
});
(document.getElementById('toggle-labels') as HTMLInputElement).addEventListener('change', (e) => {
  labels.enabled = (e.target as HTMLInputElement).checked;
});
(document.getElementById('toggle-helix') as HTMLInputElement).addEventListener('change', (e) => {
  universe.layers.helix.visible = (e.target as HTMLInputElement).checked;
});
(document.getElementById('toggle-records') as HTMLInputElement).addEventListener('change', (e) => {
  universe.layers.records.visible = (e.target as HTMLInputElement).checked;
});
(document.getElementById('toggle-vortex') as HTMLInputElement).addEventListener('change', (e) => {
  universe.layers.vortex.visible = (e.target as HTMLInputElement).checked;
});

document.getElementById('btn-reset-view')!.addEventListener('click', () => {
  stopTravel();
  closeInspector();
  layersPanel.classList.add('hidden');
  cameraRig.resetToInfiniteHorizon();
});

let lastResizeW = initW;
function handleResize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;

  // Ignore temporary vertical-only shrink when mobile soft keyboard opens for search input
  if (isTouchDevice && document.activeElement === searchInput && Math.abs(w - lastResizeW) < 4) {
    return;
  }
  lastResizeW = w;

  const aspect = w / Math.max(1, h);
  camera.fov = getResponsiveFov(aspect);
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  cameraRig.updateAspect(aspect);

  const pr = getTargetPixelRatio();
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h);
  composer.setSize(w, h);

  const bScale = isMobileViewport() ? 0.5 : 1.0;
  bloomPass.setSize(Math.max(1, Math.floor(w * bScale)), Math.max(1, Math.floor(h * bScale)));

  traveler.setPixelRatio(pr);
  for (const mat of universe.materials) {
    if (mat.uniforms.uPixelRatio) mat.uniforms.uPixelRatio.value = pr;
  }
}

window.addEventListener('resize', handleResize);
window.addEventListener('orientationchange', () => window.setTimeout(handleResize, 120));

// ============================================================================
// 7. MAIN ANIMATION LOOP
// ============================================================================
const clock = new THREE.Clock();
const travelerProj = new THREE.Vector3();

(window as unknown as Record<string, unknown>).__primeApp = {
  search: (q: string) => searchAndZoomToQuery(q),
  resetHorizon: () => {
    stopTravel();
    closeInspector();
    cameraRig.resetToInfiniteHorizon();
  },
  startTravel: () => startTravel(),
  setTravelProgress: (p: number) => {
    if (!traveler.active) startTravel();
    traveler.progress = THREE.MathUtils.clamp(p, 0, 0.999);
  },
  milestones: MILESTONE_PRIMES.map((m) => m.id),
  primeCount: catalog.length
};

function animate(): void {
  requestAnimationFrame(animate);
  if (contextLost) return;

  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (pressedKeys.size > 0) {
    const panStep = 420 * dt;
    let px = 0;
    let py = 0;
    if (pressedKeys.has('a') || pressedKeys.has('arrowleft')) px += panStep;
    if (pressedKeys.has('d') || pressedKeys.has('arrowright')) px -= panStep;
    if (pressedKeys.has('w') || pressedKeys.has('arrowup')) py += panStep;
    if (pressedKeys.has('s') || pressedKeys.has('arrowdown')) py -= panStep;
    if (px !== 0 || py !== 0) {
      cameraRig.panByScreenDelta(px, py, window.innerHeight, camera);
    }
  }

  for (const mat of universe.materials) {
    if (mat.uniforms.uTime) mat.uniforms.uTime.value = elapsed;
  }

  universe.layers.vortex.rotation.y = elapsed * 0.008;
  if (universe.highlightRing.visible) {
    universe.highlightRing.lookAt(camera.position);
    universe.highlightRing.rotation.z = elapsed * 0.8;
  }

  if (traveler.active) {
    const tf = traveler.update(dt, elapsed, camera);
    if (!tf.active) {
      syncTravelButton();
      cameraRig.resetToInfiniteHorizon();
    } else {
      cameraRig.applyDirectPose(camera, tf.cameraPos, tf.cameraLook);
      if (tf.crossedPrimeValue !== null) {
        audio.playSelectChime(tf.crossedPrimeMod30);
      }
      travelerProj.copy(tf.position).project(camera);
      if (tf.labelText && travelerProj.z >= -1 && travelerProj.z <= 1) {
        const sx = (travelerProj.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-travelerProj.y * 0.5 + 0.5) * window.innerHeight;
        elTravelerTag.textContent = tf.labelText;
        elTravelerTag.style.left = `${sx.toFixed(1)}px`;
        elTravelerTag.style.top = `${sy.toFixed(1)}px`;
        elTravelerTag.classList.remove('hidden');
      } else {
        elTravelerTag.classList.add('hidden');
      }
    }
  } else {
    cameraRig.update(camera, dt);
  }

  const depthFactor = THREE.MathUtils.clamp(1 - cameraRig.radius / cameraRig.horizonRadius, 0, 1);
  audio.update(dt, depthFactor);

  const tel = cameraRig.getTelemetry();
  elHudScale.textContent = tel.scaleText;
  elHudZoom.textContent = tel.zoomText;

  const selVal = selectedCatalogIdx !== null ? catalog[selectedCatalogIdx].value : null;
  labels.update(camera, cameraRig.target, cameraRig.radius, universe, window.innerWidth, window.innerHeight, selVal);

  composer.render();
}

animate();
