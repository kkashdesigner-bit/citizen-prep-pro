import { callEdge } from '@/lib/edge';

/**
 * Tell billing the exam date changed (set or cleared), so a monthly
 * subscription can be set to stop after the exam (stripe-portal
 * 'sync_exam_date'). The body never carries the date: the server reads it
 * from the profile itself.
 *
 * Fire-and-forget: it never throws. 200 { cancel_at } is fine; 404
 * no_subscription and 409 lifetime are normal and stay quiet; anything else
 * (and network errors) is logged.
 */
export async function syncExamDate(): Promise<void> {
  try {
    const { status } = await callEdge('stripe-portal', { action: 'sync_exam_date' });
    if (status !== 200 && status !== 404 && status !== 409) console.error('sync_exam_date failed', status);
  } catch (err) {
    console.error('sync_exam_date failed', err);
  }
}
