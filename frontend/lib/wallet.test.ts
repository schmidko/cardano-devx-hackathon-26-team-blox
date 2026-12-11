import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectWallets } from './wallet';

function stubCardano(entries: Record<string, unknown>) {
  vi.stubGlobal('window', { cardano: entries });
}

const wallet = (name: string) => ({ name, icon: 'data:', enable: async () => ({}) });

describe('detectWallets', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists CIP-30 wallets', () => {
    stubCardano({ lace: wallet('Lace'), eternl: wallet('Eternl') });
    expect(detectWallets().map((entry) => entry.name)).toEqual(['Lace', 'Eternl']);
  });

  it('hides Midnight wallets that inject a cardano entry', () => {
    stubCardano({ '1am': wallet('1AM'), lace: wallet('Lace') });
    expect(detectWallets().map((entry) => entry.name)).toEqual(['Lace']);
  });

  it('lists a wallet once even when it injects several keys', () => {
    stubCardano({ oneam: wallet('1AM'), '1am-wallet': wallet('1AM'), lace: wallet('Lace') });
    expect(detectWallets().map((entry) => entry.name)).toEqual(['Lace']);
  });

  it('collapses differently formatted names of the same wallet', () => {
    stubCardano({ lace: wallet('Lace'), 'lace-wallet': wallet('lace ') });
    expect(detectWallets()).toHaveLength(1);
  });

  it('ignores entries without an enable function', () => {
    stubCardano({ broken: { name: 'Broken' }, lace: wallet('Lace') });
    expect(detectWallets().map((entry) => entry.name)).toEqual(['Lace']);
  });
});
