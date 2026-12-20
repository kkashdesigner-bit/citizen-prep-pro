import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, loading: false }) }));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ isQuestionsLimitReached: true, loading: false }) }));
vi.mock('./SubscriptionLimitWall', () => ({ default: () => <div>LIMIT WALL</div> }));

import { ProtectedRoute } from './ProtectedRoute';

const renderAt = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/settings" element={<ProtectedRoute><div>SETTINGS</div></ProtectedRoute>} />
      <Route path="/learn" element={<ProtectedRoute><div>LEARN</div></ProtectedRoute>} />
    </Routes>
  </MemoryRouter>,
);

describe('ProtectedRoute with the free question limit reached', () => {
  it('shows the wall on product pages', () => {
    renderAt('/learn');
    expect(screen.getByText('LIMIT WALL')).toBeInTheDocument();
    expect(screen.queryByText('LEARN')).toBeNull();
  });

  it('keeps /settings reachable (account, language, deletion)', () => {
    renderAt('/settings');
    expect(screen.getByText('SETTINGS')).toBeInTheDocument();
  });
});
