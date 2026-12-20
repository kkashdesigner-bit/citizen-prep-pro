import { supabase } from '@/integrations/supabase/client';

/**
 * Server-side daily mock-exam limit (free tier).
 * can_start_exam() → boolean. start_exam(p_mode) → uuid; the limit is
 * error.code 'P0001' with message 'daily_exam_limit' (paid tiers are never
 * refused). A missing function (PGRST202) or any other error makes the
 * caller fall back to the client count.
 */

/** true/false from can_start_exam, or null when it can't be used. */
export async function canStartExam(): Promise<boolean | null> {
  try {
    const { data, error } = await (supabase as any).rpc('can_start_exam');
    if (error || typeof data !== 'boolean') return null;
    return data;
  } catch {
    return null;
  }
}

/** Register the start of a mock exam. 'limit' = daily_exam_limit reached. */
export async function startExam(mode: string): Promise<'ok' | 'limit' | 'unavailable'> {
  try {
    const { error } = await (supabase as any).rpc('start_exam', { p_mode: mode });
    if (!error) return 'ok';
    if (error.code === 'P0001' && error.message === 'daily_exam_limit') return 'limit';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}
