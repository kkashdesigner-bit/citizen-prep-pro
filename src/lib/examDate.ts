import { callEdge } from '@/lib/edge';

/**
 * Tell billing the exam date changed, so a monthly subscription can be set to
 * stop after the exam (stripe-portal 'sync_exam_date'). Fire-and-forget: it
 * never throws. "No subscription" (404) is normal and stays quiet; any other
 * failure is logged.
 */
export async function syncExamDate(): Promise<void> {
  try {
    const { status } = await callEdge('stripe-portal', { action: 'sync_exam_date' });
    if (status !== 200 && status !== 404) console.error('sync_exam_date failed', status);
  } catch (err) {
    console.error('sync_exam_date failed', err);
  }
}

/**
 * Save the exam date, then — only if the save worked — start the billing sync
 * without waiting for it. Returns whether the save worked.
 */
export async function saveExamDate(
  isoDate: string,
  save: (updates: { exam_date: string }) => Promise<boolean>,
  sync: () => Promise<void> = syncExamDate,
): Promise<boolean> {
  const ok = await save({ exam_date: isoDate });
  if (ok) void sync();
  return ok;
}
