import { supabase } from '@/integrations/supabase/client';

/**
 * Server-side daily mock-exam limit (free tier).
 * Both RPCs are optional until the migration is live: a missing function
 * (PGRST202) or any error makes the caller fall back to the client count.
 */

function readBool(data: unknown): boolean | null {
  if (typeof data === 'boolean') return data;
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof row === 'object') {
    const r = row as Record<string, unknown>;
    for (const k of ['allowed', 'can_start', 'can_start_exam', 'ok']) {
      if (typeof r[k] === 'boolean') return r[k] as boolean;
    }
  }
  return null;
}

/** true/false from can_start_exam, or null when it can't be used. */
export async function canStartExam(): Promise<boolean | null> {
  try {
    const { data, error } = await (supabase as any).rpc('can_start_exam');
    if (error) return null;
    return readBool(data);
  } catch {
    return null;
  }
}

/** Register the start of a mock exam. 'limit' = daily_exam_limit reached. */
export async function startExam(mode: string): Promise<'ok' | 'limit' | 'unavailable'> {
  try {
    const { data, error } = await (supabase as any).rpc('start_exam', { p_mode: mode });
    const text = `${error?.message ?? ''} ${error?.details ?? ''} ${(data as any)?.error ?? ''} ${(data as any)?.code ?? ''}`;
    if (text.includes('daily_exam_limit')) return 'limit';
    if (error) return 'unavailable';
    return 'ok';
  } catch {
    return 'unavailable';
  }
}
