import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { dailyStreak } from '@/lib/streak';

/**
 * Lightweight hook that computes the user's daily activity streak
 * from `user_answers`. Counts consecutive days with at least one answer.
 */
export function useStreak(): number {
  const { user } = useAuth();
  const [streak, setStreak] = useState(0);

  useEffect(() => {
    if (!user) return;

    const compute = async () => {
      // Fetch distinct dates with activity (last 60 days max)
      const sixtyDaysAgo = new Date();
      sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);

      const { data } = await supabase
        .from('user_answers')
        .select('answered_at')
        .eq('user_id', user.id)
        .gte('answered_at', sixtyDaysAgo.toISOString())
        .order('answered_at', { ascending: false });

      if (!data || data.length === 0) { setStreak(0); return; }

      // Consecutive local calendar days with at least one answer
      setStreak(dailyStreak(data.map(r => r.answered_at)));
    };

    compute();
  }, [user]);

  return streak;
}
