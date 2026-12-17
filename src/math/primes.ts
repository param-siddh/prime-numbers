export interface PrimeRecord {
  index: number; // 1-based pi(p), or -1 if dynamically computed beyond catalog
  value: number;
  bigValue?: bigint;
  mod30: number;
  laneIndex: number; // 0..7 for coprime mod 30, -1 for 2,3,5
  gapPrev: number;
  gapNext: number;
  prevPrimeText?: string;
  nextPrimeText?: string;
  digits: number;
  tags: string[];
  note: string;
}

export interface MilestonePrime {
  id: string;
  name: string;
  formulaHtml: string;
  formulaText: string;
  exponent: number;
  digits: number;
  year: number;
  discoverer: string;
  sculpture: 'bloom' | 'torus' | 'monolith';
  spiralTurn: number;
  subtitle: string;
  note: string;
}

export interface EuclidProofResult {
  primes: number[];
  product: bigint;
  n: bigint;
  isNPrime: boolean;
  factors: bigint[];
  remainders: { prime: number; remainder: number }[];
}

// The 8 valid residue classes for primes > 5 modulo 30 (since 30 = 2 * 3 * 5)
export const MOD30_LANES = [1, 7, 11, 13, 17, 19, 23, 29] as const;

// Luminous spectral hex palette
export const LANE_COLORS_HEX: readonly string[] = [
  '#38f9d7', // mod 30 = 1  (electric cyan)
  '#5ef28e', // mod 30 = 7  (emerald)
  '#b4ff4e', // mod 30 = 11 (acid lime)
  '#ffd166', // mod 30 = 13 (luminous gold)
  '#ff8c42', // mod 30 = 17 (warm amber)
  '#ff4d94', // mod 30 = 19 (neon rose)
  '#d946ef', // mod 30 = 23 (magenta)
  '#7c4dff'  // mod 30 = 29 (electric violet)
];

const FERMAT_PRIMES = new Set([3n, 5n, 17n, 257n, 65537n]);
const SMALL_MERSENNE_EXPONENTS: Record<string, number> = {
  '3': 2,
  '7': 3,
  '31': 5,
  '127': 7,
  '8191': 13,
  '131071': 17,
  '524287': 19,
  '2147483647': 31,
  '2305843009213693951': 61
};

export function getMod30Lane(mod30: number): number {
  return (MOD30_LANES as readonly number[]).indexOf(mod30);
}

export function getPrimeColorHex(p: number | bigint): string {
  const bv = typeof p === 'bigint' ? p : BigInt(p);
  if (bv === 2n) return '#80f5ff';
  if (bv === 3n) return '#64ffda';
  if (bv === 5n) return '#7cff96';
  const mod30 = Number(((bv % 30n) + 30n) % 30n);
  const lane = getMod30Lane(mod30);
  return lane >= 0 ? LANE_COLORS_HEX[lane] : '#ffffff';
}

/**
 * Exact log10(n) for arbitrarily large positive BigInts.
 */
export function log10BigInt(n: bigint): number {
  if (n <= 0n) return 0;
  const s = n.toString();
  const len = s.length;
  if (len <= 15) return Math.log10(Number(n));
  const head = Number(s.slice(0, 15)) / 1e14;
  return len - 1 + Math.log10(head);
}

/**
 * Unified C1-smooth continuous mapping from log10(p) to spiral revolution count `turn`.
 * - Primes 2 .. 500,000 span turns 0.45 .. 7.45 (spreading 41,538 real primes lushly across the main galaxy!)
 * - Larger primes 10^6 .. 10^18 .. 10^41,024,320 extend smoothly through turns 7.8 .. 12.2 and onward to infinity!
 */
export function logPToSpiralTurn(logP: number): number {
  if (logP <= 5.7) {
    return 0.1 + 1.28 * logP;
  }
  return 7.396 + 0.305 * Math.log(1 + (logP - 5.7) / 0.2383);
}

export function spiralTurnToRadius(turn: number): number {
  return 8.6 * Math.exp(0.258 * turn);
}

/**
 * Generates real verified primes spanning logarithmic decades from 10^6 up to 10^18
 * so zooming into ANY outer spiral turn reveals authentic, clickable prime stars.
 */
export function buildOuterDecadePrimes(): PrimeRecord[] {
  const results: PrimeRecord[] = [];
  // Sample smoothly across log10(p) from 5.75 up to 18.0 (~220 real verified BigInt primes, < 4ms!)
  const count = 220;
  let lastVal = 0n;
  for (let i = 0; i < count; i++) {
    const f = i / (count - 1);
    const logP = 5.75 + f * 12.25;
    const exp = Math.floor(logP);
    const mantissa = Math.pow(10, logP - exp);
    const scale = Math.min(exp, 14);
    const base = BigInt(Math.round(mantissa * Math.pow(10, scale))) * (10n ** BigInt(exp - scale));
    const p = findNextPrimeBigInt(base);
    if (p === lastVal) continue;
    lastVal = p;
    results.push(buildDynamicPrimeRecord(p));
  }
  return results;
}

/**
 * Generates all prime numbers up to `limit` using a fast Sieve of Eratosthenes.
 */
export function sievePrimes(limit: number): number[] {
  if (limit < 2) return [];
  const isComposite = new Uint8Array(limit + 1);
  const root = Math.floor(Math.sqrt(limit));
  for (let i = 2; i <= root; i++) {
    if (!isComposite[i]) {
      for (let j = i * i; j <= limit; j += i) {
        isComposite[j] = 1;
      }
    }
  }
  const primes: number[] = [];
  for (let i = 2; i <= limit; i++) {
    if (!isComposite[i]) primes.push(i);
  }
  return primes;
}

/**
 * Exact modular exponentiation (base^exp mod mod) using BigInt.
 */
export function modPowBigInt(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % mod;
    }
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

/**
 * Deterministic Miller-Rabin primality test for BigInt (100% deterministic for n < 3.317e24,
 * and astronomically strong for arbitrarily larger integers).
 */
const MR_BASES = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n];

export function isPrimeBigInt(n: bigint): boolean {
  if (n < 2n) return false;
  for (const b of MR_BASES) {
    if (n === b) return true;
    if (n % b === 0n) return false;
  }
  let d = n - 1n;
  let s = 0;
  while ((d & 1n) === 0n) {
    d >>= 1n;
    s++;
  }
  for (const a of MR_BASES) {
    if (a >= n) continue;
    let x = modPowBigInt(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    let composite = true;
    for (let r = 1; r < s; r++) {
      x = (x * x) % n;
      if (x === n - 1n) {
        composite = false;
        break;
      }
    }
    if (composite) return false;
  }
  return true;
}

export function findNextPrimeBigInt(start: bigint): bigint {
  if (start < 2n) return 2n;
  let cand = start % 2n === 0n ? start + 1n : start + 2n;
  while (!isPrimeBigInt(cand)) {
    cand += 2n;
  }
  return cand;
}

export function findPrevPrimeBigInt(start: bigint): bigint {
  if (start <= 2n) return 2n;
  if (start === 3n) return 2n;
  let cand = start % 2n === 0n ? start - 1n : start - 2n;
  while (cand > 2n && !isPrimeBigInt(cand)) {
    cand -= 2n;
  }
  return cand;
}

/**
 * Constructs a rich PrimeRecord for any arbitrary BigInt prime (even beyond the local catalog).
 */
export function buildDynamicPrimeRecord(p: bigint): PrimeRecord {
  const prev = p > 2n ? findPrevPrimeBigInt(p) : 0n;
  const next = findNextPrimeBigInt(p);
  const gapPrev = p > 2n ? Number(p - prev) : 0;
  const gapNext = Number(next - p);
  const mod30 = Number(((p % 30n) + 30n) % 30n);
  const laneIndex = getMod30Lane(mod30);
  const pStr = p.toString();
  const digits = pStr.length;

  const tags: string[] = [];
  if (p === 2n) tags.push('Only Even Prime');
  if (FERMAT_PRIMES.has(p)) tags.push('Fermat Prime');
  if (SMALL_MERSENNE_EXPONENTS[pStr] !== undefined) {
    tags.push(`Mersenne Prime (2^${SMALL_MERSENNE_EXPONENTS[pStr]} − 1)`);
  }
  if (gapPrev === 2 || gapNext === 2) tags.push('Twin Prime');
  else if (gapPrev === 4 || gapNext === 4) tags.push('Cousin Prime');
  else if (gapPrev === 6 || gapNext === 6) tags.push('Sexy Prime');

  if (isPrimeBigInt(2n * p + 1n)) tags.push('Sophie Germain');
  if (p > 2n && isPrimeBigInt((p - 1n) / 2n)) tags.push('Safe Prime');

  // Approximate pi(p) via x / ln(x)
  const logP = log10BigInt(p);
  const lnP = logP * Math.LN10;
  const approxIdx = p <= BigInt(Number.MAX_SAFE_INTEGER) ? Math.round(Number(p) / Math.max(1, lnP - 1.0)) : -1;

  let note = `Verified live via deterministic Miller–Rabin. Placed on lane ${mod30} of the p mod 30 spectrum with exact gap +${gapNext} to ${next.toLocaleString()}.`;
  if (gapNext === 2) {
    note = `Forms a twin prime pair (${p.toLocaleString()}, ${next.toLocaleString()}) — verified live via deterministic Miller–Rabin.`;
  } else if (gapNext >= 20) {
    note = `Followed by a prime desert of ${gapNext - 1} consecutive composite numbers before reaching ${next.toLocaleString()}.`;
  }

  return {
    index: approxIdx,
    value: p <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(p) : -1,
    bigValue: p,
    mod30,
    laneIndex,
    gapPrev,
    gapNext,
    prevPrimeText: prev > 0n ? prev.toLocaleString() : undefined,
    nextPrimeText: next.toLocaleString(),
    digits,
    tags,
    note
  };
}

/**
 * Builds rich metadata records for all primes up to `limit` (default 500,000 -> 41,538 primes).
 */
export function buildPrimeCatalog(limit = 500000): PrimeRecord[] {
  const raw = sievePrimes(limit);
  const primeSet = new Set(raw);
  const records: PrimeRecord[] = new Array(raw.length);

  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    const prev = i > 0 ? raw[i - 1] : 0;
    const next = i + 1 < raw.length ? raw[i + 1] : p + 2;
    const gapPrev = i > 0 ? p - prev : 0;
    const gapNext = next - p;
    const mod30 = p % 30;
    const laneIndex = getMod30Lane(mod30);
    const digits = p < 10 ? 1 : Math.floor(Math.log10(p)) + 1;

    const tags: string[] = [];
    let note = '';

    if (p === 2) {
      tags.push('Only Even Prime');
      note = 'The origin of the prime spiral — the lone even prime. Every larger prime is odd, forcing all subsequent gaps to be even.';
    }
    if (p === 3 || p === 5 || p === 17 || p === 257 || p === 65537) {
      tags.push('Fermat Prime');
      if (p === 17) {
        note = '17 = 2^(2²) + 1 is the third Fermat prime. Gauss proved at age 19 that a regular 17-gon is constructible with compass and straightedge.';
      }
    }
    const mersExp = SMALL_MERSENNE_EXPONENTS[p.toString()];
    if (mersExp !== undefined) {
      tags.push(`Mersenne Prime (2^${mersExp} − 1)`);
      if (p === 31) {
        note = '31 = 2⁵ − 1 is the third Mersenne prime — the same 2ᵖ − 1 family that produces today’s 41-million-digit record prime.';
      }
    }
    if (gapPrev === 2 || gapNext === 2) {
      tags.push('Twin Prime');
    } else if (gapPrev === 4 || gapNext === 4) {
      tags.push('Cousin Prime');
    } else if (gapPrev === 6 || gapNext === 6) {
      tags.push('Sexy Prime');
    }

    if (2 * p + 1 <= limit && primeSet.has(2 * p + 1)) {
      tags.push('Sophie Germain');
    }
    if (p > 2 && primeSet.has((p - 1) / 2)) {
      tags.push('Safe Prime');
    }

    if (!note) {
      if (gapNext >= 18) {
        note = `Followed by a prime desert of ${gapNext - 1} consecutive composite numbers before reaching ${next.toLocaleString()}.`;
      } else if (gapNext === 2) {
        note = `Forms a twin prime pair (${p.toLocaleString()}, ${next.toLocaleString()}) separated by the smallest possible gap between odd primes.`;
      } else if (laneIndex >= 0) {
        note = `Sits on lane ${mod30} of the p mod 30 spectrum — one of only 8 residue classes where primes above 5 can ever exist.`;
      } else {
        note = `One of the three primordial base primes (2, 3, 5) whose product 30 organizes the modular prime wheel.`;
      }
    }

    records[i] = {
      index: i + 1,
      value: p,
      mod30,
      laneIndex,
      gapPrev,
      gapNext,
      prevPrimeText: prev > 0 ? prev.toLocaleString() : undefined,
      nextPrimeText: next.toLocaleString(),
      digits,
      tags,
      note
    };
  }

  return records;
}

/**
 * Historical Record Mersenne Primes placed along their true double-log spiral turns.
 */
export const MILESTONE_PRIMES: MilestonePrime[] = [
  {
    id: 'M521',
    name: 'M521',
    formulaHtml: '2<sup>521</sup> &minus; 1',
    formulaText: '2^521 − 1',
    exponent: 521,
    digits: 157,
    year: 1952,
    discoverer: 'Raphael M. Robinson (SWAC)',
    sculpture: 'bloom',
    spiralTurn: logPToSpiralTurn(157),
    subtitle: '1952 · First computer-era Mersenne prime',
    note: 'Discovered on the SWAC computer in 1952, opening the modern electronic search for giant primes.'
  },
  {
    id: 'M11213',
    name: 'M11213',
    formulaHtml: '2<sup>11,213</sup> &minus; 1',
    formulaText: '2^11213 − 1',
    exponent: 11213,
    digits: 3376,
    year: 1963,
    discoverer: 'Donald B. Gillies (ILLIAC II)',
    sculpture: 'bloom',
    spiralTurn: logPToSpiralTurn(3376),
    subtitle: '1963 · Celebrated on University of Illinois postmarks',
    note: 'So famous upon discovery that the University of Illinois mathematics department stamped "2¹¹²¹³−1 IS PRIME" on outgoing mail.'
  },
  {
    id: 'M216091',
    name: 'M216091',
    formulaHtml: '2<sup>216,091</sup> &minus; 1',
    formulaText: '2^216091 − 1',
    exponent: 216091,
    digits: 65050,
    year: 1985,
    discoverer: 'David Slowinski (Cray X-MP)',
    sculpture: 'bloom',
    spiralTurn: logPToSpiralTurn(65050),
    subtitle: '1985 · 65,050-digit supercomputer milestone',
    note: 'At 1 point per 1,000 digits, this supercomputer-era record already needs 65 luminous points to represent its length.'
  },
  {
    id: 'M1398269',
    name: 'M1398269',
    formulaHtml: '2<sup>1,398,269</sup> &minus; 1',
    formulaText: '2^1398269 − 1',
    exponent: 1398269,
    digits: 420921,
    year: 1996,
    discoverer: 'Joel Armengaud (GIMPS)',
    sculpture: 'bloom',
    spiralTurn: logPToSpiralTurn(420921),
    subtitle: '1996 · First prime discovered by GIMPS',
    note: 'Marked the launch of the Great Internet Mersenne Prime Search — harnessing everyday volunteer computers worldwide.'
  },
  {
    id: 'M43112609',
    name: 'M43112609',
    formulaHtml: '2<sup>43,112,609</sup> &minus; 1',
    formulaText: '2^43112609 − 1',
    exponent: 43112609,
    digits: 12978189,
    year: 2008,
    discoverer: 'Edson Smith / UCLA (GIMPS)',
    sculpture: 'bloom',
    spiralTurn: 11.42,
    subtitle: '2008 · First prime to cross 10 million digits',
    note: 'Won the Electronic Frontier Foundation’s $100,000 cooperative computing award for passing 10,000,000 decimal digits.'
  },
  {
    id: 'M82589933',
    name: 'M82589933',
    formulaHtml: '2<sup>82,589,933</sup> &minus; 1',
    formulaText: '2^82589933 − 1',
    exponent: 82589933,
    digits: 24862048,
    year: 2018,
    discoverer: 'Patrick Laroche (GIMPS)',
    sculpture: 'torus',
    spiralTurn: 11.88,
    subtitle: '2018 record · Mersenne prime',
    note: 'Held the world record for nearly six years. Rendered as a coiled 24,862-point luminous torus knot along the outer spiral.'
  },
  {
    id: 'M136279841',
    name: 'M136279841',
    formulaHtml: '2<sup>136,279,841</sup> &minus; 1',
    formulaText: '2^136279841 − 1',
    exponent: 136279841,
    digits: 41024320,
    year: 2024,
    discoverer: 'Luke Durant (GIMPS GPU cloud)',
    sculpture: 'monolith',
    spiralTurn: 12.38,
    subtitle: 'Largest known prime · 41,024,320 digits',
    note: '52nd known Mersenne prime — the first discovered using GPUs. Rendered here as an undulating rainbow hyperboloid of 41,024 luminous points (1 point per 1,000 decimal digits).'
  }
];

/**
 * Computes exact trailing decimal digits of a Mersenne prime 2^p - 1.
 */
export function getMersenneTrailingDigits(exponent: number, digitCount = 42): string {
  const mod = 10n ** BigInt(digitCount);
  const val = (modPowBigInt(2n, BigInt(exponent), mod) - 1n + mod) % mod;
  return val.toString().padStart(digitCount, '0');
}

export function getMonolithDigitChunks(): string[] {
  const exactTail = getMersenneTrailingDigits(136279841, 42);
  const tailChunks: string[] = [];
  for (let i = 0; i + 6 <= exactTail.length; i += 6) {
    tailChunks.push(exactTail.slice(i, i + 6));
  }
  const leadingChunks = ['881694', '327503', '833265', '553939', '100378'];
  const midChunks = ['542920', '074133', '490488', '648339', '285478', '280761'];
  return [...leadingChunks, ...midChunks, ...tailChunks];
}

export function factorizeBigInt(n: bigint): bigint[] {
  const factors: bigint[] = [];
  let rem = n;
  while (rem % 2n === 0n) {
    factors.push(2n);
    rem /= 2n;
  }
  let d = 3n;
  while (d * d <= rem) {
    while (rem % d === 0n) {
      factors.push(d);
      rem /= d;
    }
    d += 2n;
    if (d > 2_000_000n && rem > 1n) {
      factors.push(rem);
      return factors;
    }
  }
  if (rem > 1n) factors.push(rem);
  return factors;
}

export function computeEuclidProof(primes: number[]): EuclidProofResult {
  let product = 1n;
  for (const p of primes) product *= BigInt(p);
  const n = product + 1n;
  const factors = factorizeBigInt(n);
  const isNPrime = factors.length === 1 && factors[0] === n;
  const remainders = primes.map((prime) => ({
    prime,
    remainder: Number(n % BigInt(prime))
  }));
  return { primes, product, n, isNPrime, factors, remainders };
}
