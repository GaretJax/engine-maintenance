/**
 * Bit-exact port of the NumPy pieces the Python replay uses:
 * `np.random.default_rng(seed)` (SeedSequence → PCG64), `Generator.integers`
 * with `endpoint=True` for small ranges (Lemire's bounded method on 32-bit
 * draws) and `Generator.permutation` of a 1-D list (Fisher–Yates with
 * `random_interval`). Matching these lets the browser reproduce the CLI's
 * paired duration draws and the random-slots lottery exactly.
 */

const MASK32 = 0xffffffff;
const INIT_A = 0x43b0d7e5;
const MULT_A = 0x931e8875;
const INIT_B = 0x8b51f9dd;
const MULT_B = 0x58f38ded;
const MIX_MULT_L = 0xca01f9dd;
const MIX_MULT_R = 0x4973f715;
const POOL_SIZE = 4;

const mul32 = (a: number, b: number) => Math.imul(a, b) >>> 0;

/** Split a nonnegative integer seed into little-endian uint32 words, like NumPy. */
function coerceToUint32(value: number | bigint): number[] {
  let v = BigInt(value);
  if (v < 0n) throw new Error("Seeds must be nonnegative.");
  if (v === 0n) return [0];
  const words: number[] = [];
  while (v > 0n) {
    words.push(Number(v & 0xffffffffn));
    v >>= 32n;
  }
  return words;
}

/** NumPy `SeedSequence` without spawn keys. */
export class SeedSequence {
  readonly pool: Uint32Array;

  constructor(entropy: number | bigint | Array<number | bigint>) {
    const items = Array.isArray(entropy) ? entropy : [entropy];
    const assembled = items.flatMap(coerceToUint32);
    this.pool = new Uint32Array(POOL_SIZE);
    let hashConst = INIT_A;
    const hashmix = (input: number) => {
      let value = (input ^ hashConst) >>> 0;
      hashConst = mul32(hashConst, MULT_A);
      value = mul32(value, hashConst);
      value = (value ^ (value >>> 16)) >>> 0;
      return value;
    };
    const mix = (x: number, y: number) => {
      let result = (mul32(MIX_MULT_L, x) - mul32(MIX_MULT_R, y)) >>> 0;
      result = (result ^ (result >>> 16)) >>> 0;
      return result;
    };
    const mixer = this.pool;
    for (let i = 0; i < POOL_SIZE; i++) {
      mixer[i] = hashmix(i < assembled.length ? assembled[i] : 0);
    }
    for (let src = 0; src < POOL_SIZE; src++) {
      for (let dst = 0; dst < POOL_SIZE; dst++) {
        if (src !== dst) mixer[dst] = mix(mixer[dst], hashmix(mixer[src]));
      }
    }
    for (let src = POOL_SIZE; src < assembled.length; src++) {
      for (let dst = 0; dst < POOL_SIZE; dst++) {
        mixer[dst] = mix(mixer[dst], hashmix(assembled[src]));
      }
    }
  }

  /** Return `n` uint32 words (call with 2×k for k uint64 words). */
  generateState(nWords: number): Uint32Array {
    const state = new Uint32Array(nWords);
    let hashConst = INIT_B;
    for (let i = 0; i < nWords; i++) {
      let value = (this.pool[i % POOL_SIZE] ^ hashConst) >>> 0;
      hashConst = mul32(hashConst, MULT_B);
      value = mul32(value, hashConst);
      value = (value ^ (value >>> 16)) >>> 0;
      state[i] = value;
    }
    return state;
  }
}

const M128 = (1n << 128n) - 1n;
const M64 = (1n << 64n) - 1n;
const PCG_MULT = 0x2360ed051fc65da44385df649fccf645n;

/** PCG64 (XSL-RR 128/64) with NumPy's buffered 32-bit output. */
export class PCG64 {
  private state = 0n;
  private inc = 0n;
  private hasUint32 = false;
  private uinteger = 0;

  constructor(seed: number | bigint | Array<number | bigint>) {
    const words = new SeedSequence(seed).generateState(8);
    const u64 = (k: number) =>
      BigInt(words[2 * k]) | (BigInt(words[2 * k + 1]) << 32n);
    const initState = (u64(0) << 64n) | u64(1);
    const initSeq = (u64(2) << 64n) | u64(3);
    this.state = 0n;
    this.inc = ((initSeq << 1n) | 1n) & M128;
    this.step();
    this.state = (this.state + initState) & M128;
    this.step();
  }

  private step() {
    this.state = (this.state * PCG_MULT + this.inc) & M128;
  }

  nextUint64(): bigint {
    this.step();
    const hi = this.state >> 64n;
    const lo = this.state & M64;
    const xored = hi ^ lo;
    const rot = hi >> 58n;
    return ((xored >> rot) | (xored << ((64n - rot) & 63n))) & M64;
  }

  nextUint32(): number {
    if (this.hasUint32) {
      this.hasUint32 = false;
      return this.uinteger;
    }
    const next = this.nextUint64();
    this.hasUint32 = true;
    this.uinteger = Number(next >> 32n);
    return Number(next & 0xffffffffn);
  }
}

/** `numpy.random.Generator` subset used by the replay. */
export class Generator {
  readonly bitgen: PCG64;

  constructor(seed: number | bigint | Array<number | bigint>) {
    this.bitgen = new PCG64(seed);
  }

  /** `integers(low, high, size, endpoint=True)` for ranges below 2^20. */
  integersInclusive(low: number, high: number, size: number): number[] {
    const range = high - low;
    if (range < 0) throw new Error("low must not exceed high");
    if (range >= 1 << 20) throw new Error("Range too large for this port.");
    const out = new Array<number>(size);
    if (range === 0) return out.fill(low);
    const excl = range + 1;
    const threshold = (MASK32 - range) % excl;
    for (let i = 0; i < size; i++) {
      let m = this.bitgen.nextUint32() * excl;
      let leftover = m % 4294967296;
      if (leftover < excl) {
        while (leftover < threshold) {
          m = this.bitgen.nextUint32() * excl;
          leftover = m % 4294967296;
        }
      }
      out[i] = low + Math.floor(m / 4294967296);
    }
    return out;
  }

  /** NumPy `random_interval(max)`: uniform integer in [0, max] by masking. */
  private interval(max: number): number {
    if (max === 0) return 0;
    let mask = max;
    mask |= mask >>> 1;
    mask |= mask >>> 2;
    mask |= mask >>> 4;
    mask |= mask >>> 8;
    mask |= mask >>> 16;
    mask >>>= 0;
    let value: number;
    do {
      value = (this.bitgen.nextUint32() & mask) >>> 0;
    } while (value > max);
    return value;
  }

  /** `permutation(list)`: a shuffled copy. */
  permutation<T>(items: readonly T[]): T[] {
    const arr = items.slice();
    for (let i = arr.length - 1; i >= 1; i--) {
      const j = this.interval(i);
      const tmp = arr[j];
      arr[j] = arr[i];
      arr[i] = tmp;
    }
    return arr;
  }
}

/** Matched base durations per replication, as `draw_maintenance_durations`. */
export function drawDurations(
  minDuration: number,
  maxDuration: number,
  engineCount: number,
  replications: number,
  seed: number,
): number[][] {
  const rng = new Generator(seed);
  const draws: number[][] = [];
  for (let r = 0; r < replications; r++) {
    draws.push(rng.integersInclusive(minDuration, maxDuration, engineCount));
  }
  return draws;
}
