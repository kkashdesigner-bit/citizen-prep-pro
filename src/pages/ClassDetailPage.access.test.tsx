import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const useClassDetailMock = vi.fn();
let mockTier: 'free' | 'standard' | 'premium' | 'lifetime' = 'free';
let mockParcours: any;

vi.mock('@/hooks/useClassDetail', () => ({ useClassDetail: (id: any) => useClassDetailMock(id) }));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ tier: mockTier, loading: false }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, loading: false }) }));
vi.mock('@/hooks/useParcours', () => ({ useParcours: () => mockParcours }));
vi.mock('@/contexts/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, language: 'fr' }) }));
vi.mock('@/components/SubscriptionGate', () => ({
  default: ({ open, onOpenChange, requiredTier }: any) => (open ? (
    <div data-testid="gate">{requiredTier}<button onClick={() => onOpenChange(false)}>close-gate</button></div>
  ) : null),
}));

import ClassDetailPage from './ClassDetailPage';

const C1 = '11111111-1111-1111-1111-111111111111';
const C2 = '22222222-2222-2222-2222-222222222222';
const classes = [
  { id: C1, class_number: 1, title: 'Classe Un', description: '', estimated_minutes: 5 },
  { id: C2, class_number: 2, title: 'Classe Deux', description: '', estimated_minutes: 5 },
];
const lesson = {
  class_number: 2, title: 'Classe Deux', description: '', estimated_minutes: 5,
  content_markdown: 'LESSON BODY', questions: [], locked: false,
};

function renderAt(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/parcours/classe/${id}`]}>
      <Routes>
        <Route path="/parcours/classe/:id" element={<ClassDetailPage />} />
        <Route path="/parcours" element={<div>PARCOURS PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ClassDetailPage access', () => {
  beforeEach(() => {
    useClassDetailMock.mockReset();
    useClassDetailMock.mockImplementation((id: any) =>
      id ? { data: { ...lesson }, loading: false, error: null } : { data: null, loading: true, error: null });
    mockParcours = { classes, progress: {}, ready: true, loading: false };
    mockTier = 'free';
  });

  it('free + locked class → gate only: lesson never requested nor shown', async () => {
    renderAt(C2);
    expect(await screen.findByTestId('gate')).toHaveTextContent('standard');
    expect(useClassDetailMock.mock.calls.every(([id]) => !id)).toBe(true);
    expect(screen.queryByText(/LESSON BODY/)).toBeNull();
  });

  it('free + id outside the path → gate only', async () => {
    renderAt('ffffffff-ffff-ffff-ffff-ffffffffffff');
    expect(await screen.findByTestId('gate')).toBeInTheDocument();
    expect(useClassDetailMock.mock.calls.every(([id]) => !id)).toBe(true);
  });

  it('nothing is requested while Parcours data is not ready', () => {
    mockParcours = { classes: [], progress: {}, ready: false, loading: true };
    renderAt(C2);
    expect(screen.queryByTestId('gate')).toBeNull();
    expect(useClassDetailMock.mock.calls.every(([id]) => !id)).toBe(true);
  });

  it('standard + class 2 with class 1 not done → Premium gate (free navigation), page order kept', async () => {
    mockTier = 'standard';
    renderAt(C2);
    // The Standard paywall hides itself for Standard users, so a denied
    // Standard user must be offered Premium (free navigation between classes).
    expect(await screen.findByTestId('gate')).toHaveTextContent('premium');
    expect(screen.queryByText(/LESSON BODY/)).toBeNull();
  });

  it.each(['premium', 'lifetime'] as const)('%s → lesson loads', async (tier) => {
    mockTier = tier;
    renderAt(C2);
    await waitFor(() => expect(useClassDetailMock).toHaveBeenLastCalledWith(C2));
    expect(screen.queryByTestId('gate')).toBeNull();
  });

  it('closing the gate goes to /parcours', async () => {
    renderAt(C2);
    fireEvent.click(await screen.findByText('close-gate'));
    expect(await screen.findByText('PARCOURS PAGE')).toBeInTheDocument();
  });

  it('server says locked (get_class_content NULL) → gate only, even when the client allowed it', async () => {
    mockTier = 'premium';
    useClassDetailMock.mockImplementation((id: any) =>
      id ? { data: { ...lesson, content_markdown: '', questions: [], locked: true }, loading: false, error: null } : { data: null, loading: true, error: null });
    renderAt(C2);
    expect(await screen.findByTestId('gate')).toBeInTheDocument();
  });
});
