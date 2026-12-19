import * as THREE from 'three';
import { PlacedPrime, PrimeUniverseData } from '../scene/PrimeUniverse';

interface PoolItem {
  el: HTMLDivElement;
  inUse: boolean;
}

interface PlacedRect {
  x: number;
  y: number;
  halfW: number;
  halfH: number;
}

const SPECIAL_PRIMES = new Set([2, 17, 31, 127, 257, 8191, 65537, 131071]);

/**
 * Spatial 3D-to-2D projected label engine with screen-space de-overlapping
 * and responsive mobile margin / density guards.
 */
export class LabelOverlay {
  private readonly container: HTMLElement;
  private readonly pool: PoolItem[] = [];
  private readonly proj = new THREE.Vector3();
  private readonly occupied: PlacedRect[] = [];
  public enabled = true;

  constructor(container: HTMLElement, poolSize = 72) {
    this.container = container;
    for (let i = 0; i < poolSize; i++) {
      const el = document.createElement('div');
      el.className = 'world-label';
      el.style.opacity = '0';
      el.style.display = 'none';
      this.container.appendChild(el);
      this.pool.push({ el, inUse: false });
    }
  }

  private acquire(): HTMLDivElement | null {
    for (const item of this.pool) {
      if (!item.inUse) {
        item.inUse = true;
        return item.el;
      }
    }
    return null;
  }

  public update(
    camera: THREE.PerspectiveCamera,
    focusTarget: THREE.Vector3,
    cameraRadius: number,
    universe: PrimeUniverseData,
    width: number,
    height: number,
    selectedPrimeValue: number | null
  ): void {
    for (const item of this.pool) {
      item.inUse = false;
    }
    this.occupied.length = 0;

    if (!this.enabled) {
      this.hideUnused();
      return;
    }

    const camPos = camera.position;
    const isNarrow = width <= 768;

    // 1. Dynamic searched-prime cluster labels (highest priority)
    for (const dl of universe.dynamicLabels) {
      const d = camPos.distanceTo(dl.position);
      if (d > 260) continue;
      this.place(
        dl.position,
        dl.text,
        dl.special ? 'world-label special' : 'world-label',
        1.0,
        camera,
        width,
        height,
        false
      );
    }

    // 2. Milestone sculpture badges (compact wording on narrow mobile screens)
    for (const pm of universe.placedMilestones) {
      const dist = camPos.distanceTo(pm.position);
      const maxD = pm.milestone.sculpture === 'monolith' ? 1450 : pm.milestone.sculpture === 'torus' ? 1350 : 1050;
      const minD = pm.milestone.sculpture === 'monolith' ? 95 : pm.milestone.sculpture === 'torus' ? 42 : 12;
      if (dist > maxD || dist < minD) continue;
      const alpha = THREE.MathUtils.clamp((maxD - dist) / 240, 0.55, 0.9);
      const label = isNarrow
        ? pm.milestone.sculpture === 'monolith'
          ? `${pm.milestone.name} · 41M`
          : pm.milestone.sculpture === 'torus'
          ? `${pm.milestone.name} · 24.8M`
          : pm.milestone.name
        : pm.milestone.sculpture === 'monolith'
        ? `${pm.milestone.name} · 41M digits`
        : pm.milestone.sculpture === 'torus'
        ? `${pm.milestone.name} · 24.8M digits`
        : `${pm.milestone.name} · ${pm.milestone.digits.toLocaleString()}d`;
      this.place(pm.position, label, 'world-label milestone-tag', alpha, camera, width, height, true);
    }

    // 3. Floating 6-digit substrings along the M136279841 rainbow monolith
    const monoDist = camPos.distanceTo(universe.monolithBase);
    if (monoDist < 220) {
      const baseAlpha = THREE.MathUtils.clamp((210 - monoDist) / 55, 0, 0.94);
      for (const chunk of universe.monolithChunks) {
        const d = camPos.distanceTo(chunk.position);
        if (d > 195) continue;
        this.place(chunk.position, chunk.text, 'world-label digit-chunk', baseAlpha, camera, width, height, true);
      }
    }

    // 4. Dynamic spatial prime labels — reveal real primes around wherever user zooms!
    if (cameraRadius < 185) {
      const searchR = Math.min(64, Math.max(9, cameraRadius * 0.75));
      const searchRSq = searchR * searchR;
      const candidates: { pp: PlacedPrime; score: number; distToTarget: number }[] = [];

      for (let i = 0; i < universe.placedPrimes.length; i++) {
        const pp = universe.placedPrimes[i];
        const dTargetSq = focusTarget.distanceToSquared(pp.position);
        if (dTargetSq > searchRSq) continue;
        const distToTarget = Math.sqrt(dTargetSq);
        const isSel = selectedPrimeValue !== null && pp.record.value === selectedPrimeValue;
        const isSpec = SPECIAL_PRIMES.has(pp.record.value) || pp.record.bigValue !== undefined;
        const score = isSel ? -1000 : isSpec ? distToTarget * 0.45 : distToTarget;
        candidates.push({ pp, score, distToTarget });
      }

      candidates.sort((a, b) => a.score - b.score);

      const maxShown = Math.min(isNarrow ? 15 : 28, candidates.length);
      for (let i = 0; i < maxShown; i++) {
        const { pp, distToTarget } = candidates[i];
        const isSel = selectedPrimeValue !== null && pp.record.value === selectedPrimeValue;
        const isSpec = SPECIAL_PRIMES.has(pp.record.value) || isSel;
        const labelText = pp.record.bigValue ? pp.record.bigValue.toLocaleString() : pp.record.value.toLocaleString();
        const alpha = isSel
          ? 1.0
          : THREE.MathUtils.clamp(1.0 - distToTarget / (searchR * 1.08), 0.3, 0.95);
        this.place(
          pp.position,
          labelText,
          isSpec ? 'world-label special' : 'world-label',
          alpha,
          camera,
          width,
          height,
          !isSel
        );
      }
    }

    this.hideUnused();
  }

  private place(
    worldPos: THREE.Vector3,
    text: string,
    className: string,
    alpha: number,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    checkOverlap: boolean
  ): void {
    if (alpha <= 0.04) return;
    this.proj.copy(worldPos).project(camera);
    if (this.proj.z < -1 || this.proj.z > 1) return;

    const sx = (this.proj.x * 0.5 + 0.5) * width;
    const sy = (-this.proj.y * 0.5 + 0.5) * height;
    const isNarrow = width <= 768;
    const padX = isNarrow ? 34 : 44;
    const padTop = isNarrow ? 68 : 82;
    const padBottom = isNarrow ? 68 : 66;
    if (sx < padX || sx > width - padX || sy < padTop || sy > height - padBottom) return;

    // Avoid bottom-left dock pill & bottom-right zoom stack
    if (sx < 200 && sy > height - 74) return;
    if (sx > width - 70 && sy > height - 165) return;

    const halfW = Math.max(18, text.length * (isNarrow ? 3.8 : 4.2) + 7);
    const halfH = isNarrow ? 11 : 12;

    if (checkOverlap) {
      for (const rect of this.occupied) {
        if (Math.abs(sx - rect.x) < halfW + rect.halfW && Math.abs(sy - rect.y) < halfH + rect.halfH) {
          return;
        }
      }
    }

    const el = this.acquire();
    if (!el) return;
    this.occupied.push({ x: sx, y: sy, halfW, halfH });

    if (el.textContent !== text) el.textContent = text;
    if (el.className !== className) el.className = className;
    el.style.display = 'block';
    el.style.opacity = alpha.toFixed(2);
    el.style.left = `${sx.toFixed(1)}px`;
    el.style.top = `${sy.toFixed(1)}px`;
  }

  private hideUnused(): void {
    for (const item of this.pool) {
      if (!item.inUse && item.el.style.display !== 'none') {
        item.el.style.display = 'none';
      }
    }
  }
}
