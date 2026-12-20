import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

const { rpc, toast } = vi.hoisted(() => ({ rpc: vi.fn(), toast: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
vi.mock('sonner', () => ({ toast: Object.assign(toast, { error: toast, success: toast }) }));

import {
  generateReferralCode,
  buildReferralUrl,
  REFERRAL_STORAGE_KEY,
  captureReferralFromUrl,
  claimStoredReferral,
} from './referral';

describe('generateReferralCode', () => {
  test('produces 8-character uppercase code', () => {
    const code = generateReferralCode('a1b2c3d4-e5f6-7890-abcd-ef1234567890');
    expect(code).toHaveLength(8);
    expect(code).toBe(code.toUpperCase());
  });

  test('strips hyphens from UUID', () => {
    const code = generateReferralCode('aaaa-bbbb-cccc-dddd');
    expect(code).not.toContain('-');
  });

  test('is deterministic — same input always gives same code', () => {
    const id = '12345678-abcd-efgh-ijkl-mnopqrstuvwx';
    expect(generateReferralCode(id)).toBe(generateReferralCode(id));
  });
});

describe('buildReferralUrl', () => {
  test('produces valid URL with ref param', () => {
    const url = buildReferralUrl('ABCD1234');
    expect(url).toBe('https://gocivique.fr?ref=ABCD1234');
  });
});

describe('captureReferralFromUrl', () => {
  beforeEach(() => localStorage.clear());

  test('the storage key is gocivique_ref', () => {
    expect(REFERRAL_STORAGE_KEY).toBe('gocivique_ref');
  });

  test('?ref=ab12cd34 stores AB12CD34', () => {
    captureReferralFromUrl('?ref=ab12cd34');
    expect(localStorage.getItem('gocivique_ref')).toBe('AB12CD34');
  });

  test('works among other params', () => {
    captureReferralFromUrl('?utm_source=wa&ref=AB12CD34&x=1');
    expect(localStorage.getItem('gocivique_ref')).toBe('AB12CD34');
  });

  test.each([
    ['?ref=<script>'],
    ['?ref=%3Cscript%3E'],
    ['?ref=%3Cscript%3Ealert(1)%3C%2Fscript%3E'],
    ['?ref=AB12CD345'],
    ['?ref=AB12CD3'],
    ['?ref='],
    ['?ref=AB12-D34'],
    [''],
    ['?utm_source=x'],
  ])('%s stores nothing', (search) => {
    captureReferralFromUrl(search);
    expect(localStorage.getItem('gocivique_ref')).toBeNull();
  });

  test('an invalid ref leaves an existing stored code untouched', () => {
    localStorage.setItem('gocivique_ref', 'ZZZZ9999');
    captureReferralFromUrl('?ref=<script>');
    captureReferralFromUrl('');
    expect(localStorage.getItem('gocivique_ref')).toBe('ZZZZ9999');
  });

  test('does not throw when localStorage throws', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => captureReferralFromUrl('?ref=AB12CD34')).not.toThrow();
    spy.mockRestore();
  });
});

describe('claimStoredReferral', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    rpc.mockReset();
    toast.mockReset();
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    expect(toast).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  test('older backend (PGRST202): keeps the code for a later claim', async () => {
    localStorage.setItem(REFERRAL_STORAGE_KEY, 'AB12CD34');
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    await claimStoredReferral();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(REFERRAL_STORAGE_KEY)).toBe('AB12CD34');
  });

  test('no stored code: no RPC call', async () => {
    await claimStoredReferral();
    expect(rpc).not.toHaveBeenCalled();
  });

  test.each(['linked', 'self', 'too_old', 'already_linked', 'unknown_code'])(
    'calls the RPC once with the code and clears the key (status %s)',
    async (status) => {
      localStorage.setItem('gocivique_ref', 'AB12CD34');
      rpc.mockResolvedValue({ data: status, error: null });
      await claimStoredReferral();
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith('claim_referral', { p_code: 'AB12CD34' });
      expect(localStorage.getItem('gocivique_ref')).toBeNull();
    },
  );

  test('a returned error is silent and the key is cleared', async () => {
    localStorage.setItem('gocivique_ref', 'AB12CD34');
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(claimStoredReferral()).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('gocivique_ref')).toBeNull();
  });

  test('a thrown error (rejected) is silent, never throws, and the key is cleared', async () => {
    localStorage.setItem('gocivique_ref', 'AB12CD34');
    rpc.mockRejectedValue(new Error('network'));
    await expect(claimStoredReferral()).resolves.toBeUndefined();
    expect(localStorage.getItem('gocivique_ref')).toBeNull();
  });

  test('a synchronous throw is silent too', async () => {
    localStorage.setItem('gocivique_ref', 'AB12CD34');
    rpc.mockImplementation(() => {
      throw new Error('sync');
    });
    await expect(claimStoredReferral()).resolves.toBeUndefined();
    expect(localStorage.getItem('gocivique_ref')).toBeNull();
  });

  test('two concurrent claims make one RPC call', async () => {
    localStorage.setItem('gocivique_ref', 'AB12CD34');
    let resolve!: (v: unknown) => void;
    rpc.mockReturnValue(new Promise((r) => (resolve = r)));
    const a = claimStoredReferral();
    const b = claimStoredReferral();
    resolve({ data: 'linked', error: null });
    await Promise.all([a, b]);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('gocivique_ref')).toBeNull();
  });

  test('a later claim with a new code works again (guard resets)', async () => {
    rpc.mockResolvedValue({ data: 'linked', error: null });
    localStorage.setItem('gocivique_ref', 'AB12CD34');
    await claimStoredReferral();
    localStorage.setItem('gocivique_ref', 'CD34EF56');
    await claimStoredReferral();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('claim_referral', { p_code: 'CD34EF56' });
  });

  test('throwing localStorage: no throw', async () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await expect(claimStoredReferral()).resolves.toBeUndefined();
    expect(rpc).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
