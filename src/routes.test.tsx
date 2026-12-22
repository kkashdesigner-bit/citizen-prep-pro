import { describe, it, expect } from 'vitest';
import { isValidElement } from 'react';
import { routes } from './routes';

type R = { path?: string; element?: unknown; children?: R[] };
const flat = (rs: R[]): R[] => rs.flatMap((r) => [r, ...(r.children ? flat(r.children) : [])]);

describe('payment return routes', () => {
  const all = flat(routes as R[]);
  const byPath = (p: string) => all.find((r) => r.path === p);

  it('serves the thank-you page at /subscription-success (where checkout returns buyers)', () => {
    const route = byPath('subscription-success');
    expect(route).toBeDefined();
    const success = byPath('success');
    expect(isValidElement(route!.element) && isValidElement(success!.element)).toBe(true);
    expect((route!.element as any).type).toBe((success!.element as any).type);
  });

  it('keeps /success working', () => {
    expect(byPath('success')).toBeDefined();
  });
});
