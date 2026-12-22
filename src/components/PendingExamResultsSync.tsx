import { useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { flushPendingExamResults } from '@/lib/examHistory';
import { flushPendingAnswers } from '@/lib/pendingAnswers';

/**
 * Saves the exam results and quiz answers kept on this device after a failed save,
 * once the user is known. Renders nothing.
 */
export default function PendingExamResultsSync() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId) return;
    flushPendingExamResults(userId);
    flushPendingAnswers(userId);
  }, [userId]);
  return null;
}
