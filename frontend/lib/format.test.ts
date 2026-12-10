import { describe, expect, it } from 'vitest';
import { formatAda, percent, shortHash } from './format';

describe('formatAda', () => {
  it('formats whole ada without decimals', () => {
    expect(formatAda(5_000_000n)).toBe('5');
  });

  it('keeps up to two decimals and trims trailing zeros', () => {
    expect(formatAda(1_234_567n)).toBe('1.23');
    expect(formatAda(1_200_000n)).toBe('1.2');
    expect(formatAda(1_000_001n)).toBe('1');
  });

  it('handles negatives and numbers', () => {
    expect(formatAda(-2_500_000n)).toBe('-2.5');
    expect(formatAda(2_500_000)).toBe('2.5');
  });

  it('rejects non-integer numbers', () => {
    expect(() => formatAda(1.5)).toThrow(TypeError);
  });
});

describe('shortHash', () => {
  it('leaves short values untouched', () => {
    expect(shortHash('abc123')).toBe('abc123');
  });

  it('shortens long hashes with an ellipsis', () => {
    expect(shortHash('0123456789abcdef', 4, 2)).toBe('0123…ef');
  });
});

describe('percent', () => {
  it('rounds and clamps', () => {
    expect(percent(23n, 100n)).toBe(23);
    expect(percent(0n, 0n)).toBe(0);
    expect(percent(150n, 100n)).toBe(100);
  });
});
