/**
 * Small, dependency-free formatting helpers. Kept pure so they are easy to test
 * and reusable in server components and route handlers alike.
 */

const LOVELACE_PER_ADA = 1_000_000n;

/** Format lovelace as ADA with up to `digits` decimals, without trailing zeros. */
export function formatAda(lovelace: bigint | number | string, digits = 2): string {
  const value = toBigInt(lovelace);
  const negative = value < 0n;
  const abs = negative ? -value : value;

  const whole = abs / LOVELACE_PER_ADA;
  const fraction = abs % LOVELACE_PER_ADA;

  const padded = fraction.toString().padStart(6, '0').slice(0, digits).replace(/0+$/, '');
  const body = padded.length > 0 ? `${whole}.${padded}` : `${whole}`;

  return negative ? `-${body}` : body;
}

/** Shorten a hex hash for display: first `head` and last `tail` characters. */
export function shortHash(hash: string, head = 8, tail = 6): string {
  const value = hash.trim();
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

/** Whole percent of `part` in `total`, clamped to 0..100. `total = 0` yields 0. */
export function percent(part: bigint | number, total: bigint | number): number {
  const p = Number(toBigInt(part));
  const t = Number(toBigInt(total));
  if (t <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((p / t) * 100)));
}

function toBigInt(value: bigint | number | string): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`not a finite number: ${value}`);
    if (!Number.isInteger(value)) throw new TypeError(`not an integer: ${value}`);
    return BigInt(value);
  }
  if (typeof value === 'string') return BigInt(value.trim());
  throw new TypeError('unsupported value');
}
