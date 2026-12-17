import * as THREE from 'three';

/**
 * Custom additive luminous point shader for prime nodes, record blooms, and the 41,024-dot monolith.
 * Supports per-vertex alpha and tunable white-core mixing so dense point clouds preserve vivid
 * saturated rainbow hues without clipping to white fog.
 */
export function createGlowPointMaterial(options: {
  sizeScale?: number;
  opacity?: number;
  pulseStrength?: number;
  whiteCore?: number;
  maxPointSize?: number;
} = {}): THREE.ShaderMaterial {
  const {
    sizeScale = 1.0,
    opacity = 1.0,
    pulseStrength = 0.06,
    whiteCore = 0.45,
    maxPointSize = 26.0
  } = options;

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uSizeScale: { value: sizeScale },
      uOpacity: { value: opacity },
      uPulseStrength: { value: pulseStrength },
      uWhiteCore: { value: whiteCore },
      uMaxPointSize: { value: maxPointSize }
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      attribute float aAlpha;
      attribute vec3 aColor;

      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uSizeScale;
      uniform float uPulseStrength;
      uniform float uMaxPointSize;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vColor = aColor;
        float pulse = 1.0 + sin(uTime * 1.5 + aPhase) * uPulseStrength;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.5, -mvPosition.z);
        float ptSize = aSize * uSizeScale * pulse * uPixelRatio * (185.0 / dist);
        gl_PointSize = clamp(ptSize, 1.2, uMaxPointSize * uPixelRatio);
        vAlpha = aAlpha * smoothstep(1050.0, 260.0, dist);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uWhiteCore;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec2 uv = gl_PointCoord - vec2(0.5);
        float d = length(uv);
        if (d > 0.5) discard;

        float core = exp(-d * d * 42.0);
        float halo = exp(-d * d * 12.0) * 0.48;
        vec3 col = mix(vColor, vec3(1.0, 0.99, 0.96), core * uWhiteCore);
        float alpha = clamp((core + halo) * uOpacity * vAlpha, 0.0, 1.0);
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
}

/**
 * Custom additive luminous filament shader for prime-gap arches, mod-30 helix ribbons,
 * spiral wave fins, and the infinite outer vortex streamlines.
 */
export function createFilamentMaterial(options: {
  opacity?: number;
  shimmer?: number;
} = {}): THREE.ShaderMaterial {
  const { opacity = 0.78, shimmer = 0.1 } = options;

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: opacity },
      uShimmer: { value: shimmer }
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aAlpha;
      attribute float aFlow;

      uniform float uTime;
      uniform float uShimmer;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vColor = aColor;
        float wave = 1.0 + sin(aFlow * 6.28318 - uTime * 1.25) * uShimmer;
        vAlpha = aAlpha * wave;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        float a = clamp(vAlpha * uOpacity, 0.0, 1.0);
        if (a < 0.004) discard;
        gl_FragColor = vec4(vColor * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
}
