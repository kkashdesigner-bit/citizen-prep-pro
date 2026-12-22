import { useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { flushPendingExamResults } from '@/lib/examHistory';

/** Saves exam results kept on this device after a failed save, once the user is known. Renders nothing. */
export default function PendingExamResultsSync() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  useEffect(() => {
    if (userId) flushPendingExamResults(userId);
  }, [userId]);
  return null;
}
