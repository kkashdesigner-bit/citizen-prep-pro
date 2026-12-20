import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { AccessKind } from '@/hooks/useAccessKind';

// Real French strings: LanguageContext is not mocked (no provider → French).
import CancelShortcut, { useCancelFromUrl } from './CancelShortcut';

const LABEL = 'Résilier mon abonnement';

describe('CancelShortcut (Settings → Profil)', () => {
  const renderLink = (kind: AccessKind, cancelPending = false) =>
    render(<MemoryRouter><CancelShortcut kind={kind} cancelPending={cancelPending} /></MemoryRouter>);

  it('monthly (active or trialing — both are kind "monthly"): the link is there and goes to the confirmation', () => {
    renderLink('monthly');
    expect(screen.getByRole('link', { name: LABEL })).toHaveAttribute('href', '/settings?tab=subscription&cancel=1');
  });

  it.each(['pass', 'lifetime', 'free', 'unknown'] as const)('%s: no link', (kind) => {
    renderLink(kind);
    expect(screen.queryByRole('link', { name: LABEL })).toBeNull();
    expect(screen.queryByText(LABEL)).toBeNull();
  });

  it('monthly with a cancellation already pending: no link', () => {
    renderLink('monthly', true);
    expect(screen.queryByRole('link', { name: LABEL })).toBeNull();
  });
});

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

function Harness({ kind, ready = true, cancelPending = false }: { kind: AccessKind; ready?: boolean; cancelPending?: boolean }) {
  const [open, setOpen] = useState(false);
  useCancelFromUrl({ kind, cancelPending, ready, onOpen: () => setOpen(true) });
  return (
    <>
      {open && <div role="alertdialog">confirm</div>}
      <Where />
    </>
  );
}

const renderAt = (url: string, props: Parameters<typeof Harness>[0]) =>
  render(<MemoryRouter initialEntries={[url]}><Harness {...props} /></MemoryRouter>);

describe('useCancelFromUrl (?cancel=1)', () => {
  it('monthly: opens the confirmation and drops cancel=1 from the URL', async () => {
    renderAt('/settings?tab=subscription&cancel=1', { kind: 'monthly' });
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/settings\?tab=subscription$/));
  });

  it.each(['pass', 'lifetime', 'free'] as const)('%s: cancel=1 does nothing (and is dropped)', async (kind) => {
    renderAt('/settings?tab=subscription&cancel=1', { kind });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/settings\?tab=subscription$/));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('monthly with a cancellation already pending: does not open', async () => {
    renderAt('/settings?tab=subscription&cancel=1', { kind: 'monthly', cancelPending: true });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/settings\?tab=subscription$/));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('waits while access is still loading (keeps cancel=1)', () => {
    renderAt('/settings?tab=subscription&cancel=1', { kind: 'unknown', ready: false });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('cancel=1');
  });

  it('without cancel=1: nothing happens', () => {
    renderAt('/settings?tab=subscription', { kind: 'monthly' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('opens only once (a re-render does not reopen it after closing)', async () => {
    function Closable() {
      const [open, setOpen] = useState(false);
      const [n, setN] = useState(0);
      useCancelFromUrl({ kind: 'monthly', cancelPending: false, ready: true, onOpen: () => { setOpen(true); setN((x) => x + 1); } });
      return (
        <>
          {open && <button onClick={() => setOpen(false)}>close</button>}
          <span data-testid="n">{n}</span>
        </>
      );
    }
    render(<MemoryRouter initialEntries={['/settings?tab=subscription&cancel=1']}><Closable /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'close' }));
    expect(screen.getByTestId('n')).toHaveTextContent('1');
  });
});
