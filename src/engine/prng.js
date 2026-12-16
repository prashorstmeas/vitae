/**
 * Deterministic PRNG utilities (Mulberry32 + Box-Muller normal distribution)
 * so biological simulations are reproducible for a given genetic/life seed.
 */

export function createPRNG(seed = 42) {
  let state = (Number(seed) >>> 0) || 1;

  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function gaussian(mean = 0, stdDev = 1) {
    let u1 = 0;
    let u2 = 0;
    while (u1 <= 1e-12) u1 = next();
    u2 = next();
    const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return mean + z0 * stdDev;
  }

  function chance(probability) {
    return next() < probability;
  }

  function range(min, max) {
    return min + next() * (max - min);
  }

  function pick(items) {
    if (!items || items.length === 0) return null;
    return items[Math.floor(next() * items.length)];
  }

  return { next, gaussian, chance, range, pick };
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
