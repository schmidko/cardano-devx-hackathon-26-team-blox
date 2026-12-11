import { describe, expect, it } from 'vitest';
import { parseAddressLines } from './whitelist';

describe('parseAddressLines', () => {
  it('keeps one address per line in order', () => {
    expect(parseAddressLines('addr_test1a\naddr_test1b\n')).toEqual(['addr_test1a', 'addr_test1b']);
  });

  it('drops blanks, comments, padding and duplicates', () => {
    const text = ['', '  # the pool crew  ', ' addr_test1a ', 'addr_test1a', '', 'addr_test1b'].join('\n');
    expect(parseAddressLines(text)).toEqual(['addr_test1a', 'addr_test1b']);
  });

  it('returns nothing for an empty box', () => {
    expect(parseAddressLines('   \n\n')).toEqual([]);
  });
});
