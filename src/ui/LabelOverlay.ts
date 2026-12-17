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
 * Spatial 3D-to-2D projected label engine with automatic screen-space collision avoidance.
 * Dynamically reveals crisp prime numbers around whichever region of the spiral the user zooms into!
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

    // 1. Dynamic searched-prime cluster labels (always highest priority — works for any arbitrary BigInt prime!)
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

    // 2. Milestone sculpture badges (visible from Infinite Horizon down to mid-close view)
    for (const pm of universe.placedMilestones) {
      const dist = camPos.distanceTo(pm.position);
      const maxD = pm.milestone.sculpture === 'monolith' ? 950 : pm.milestone.sculpture === 'torus' ? 880 : 680;
      const minD = pm.milestone.sculpture === 'monolith' ? 95 : pm.milestone.sculpture === 'torus' ? 42 : 12;
      if (dist > maxD || dist < minD) continue;
      const alpha = THREE.MathUtils.clamp((maxD - dist) / 220, 0.55, 0.9);
      const label =
        pm.milestone.sculpture === 'monolith'
          ? `${pm.milestone.name} · 41M digits`
          : pm.milestone.sculpture === 'torus'
          ? `${pm.milestone.name} · 24.8M digits`
          : `${pm.milestone.name} · ${pm.milestone.digits.toLocaleString()}d`;
      this.place(pm.position, label, 'world-label milestone-tag', alpha, camera, width, height, true);
    }

    // 3. Floating 6-digit substrings along the M136279841 rainbow monolith when zoomed near it
    const monoDist = camPos.distanceTo(universe.monolithBase);
    if (monoDist < 220) {
      const baseAlpha = THREE.MathUtils.clamp((210 - monoDist) / 55, 0, 0.94);
      for (const chunk of universe.monolithChunks) {
        const d = camPos.distanceTo(chunk.position);
        if (d > 195) continue;
        this.place(chunk.position, chunk.text, 'world-label digit-chunk', baseAlpha, camera, width, height, true);
      }
    }

    // 4. Dynamic spatial prime labels — reveal real prime numbers around wherever the user zooms!
    if (cameraRadius < 185) {
      // Search radius scales smoothly with zoom altitude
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
        // Prioritize selected prime, special primes, and closest primes to focal target
        const score = isSel ? -1000 : isSpec ? distToTarget * 0.45 : distToTarget;
        candidates.push({ pp, score, distToTarget });
      }

      candidates.sort((a, b) => a.score - b.score);

      const maxShown = Math.min(28, candidates.length);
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
    if (sx < 44 || sx > width - 44 || sy < 94 || sy > height - 68) return;

    // Avoid bottom-left telemetry card
    if (sx < 210 && sy > height - 180) return;

    const halfW = Math.max(20, text.length * 4.2 + 8);
    const halfH = 12;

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
