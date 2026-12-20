import { syncExamDate } from '@/lib/syncExamDate';

/**
 * Save the exam date — or clear it with null — then, only if the save worked,
 * start the billing sync without waiting for it. Returns whether the save worked.
 */
export async function saveExamDate(
  isoDate: string | null,
  save: (updates: { exam_date: string | null }) => Promise<boolean>,
  sync: () => Promise<void> = syncExamDate,
): Promise<boolean> {
  const ok = await save({ exam_date: isoDate });
  if (ok) void sync();
  return ok;
}
