import * as crypto from 'crypto';

const RNG_SCALE = 1_000_000_000;

/** Uniform [0,1) backed by crypto, safe under Node's randomInt range limit. */
export const cryptoRng = (): number => crypto.randomInt(0, RNG_SCALE) / RNG_SCALE;

/** A fair six-sided die. */
export const rollDie = (): number => crypto.randomInt(1, 7);
