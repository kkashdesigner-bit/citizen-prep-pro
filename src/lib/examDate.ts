/**
 * Save the exam date — or clear it with null. Returns whether the save worked.
 * The date drives the plan recommendation and the Jour J countdown only; it
 * never changes billing (the monthly plan renews until cancelled).
 */
export async function saveExamDate(
  isoDate: string | null,
  save: (updates: { exam_date: string | null }) => Promise<boolean>,
): Promise<boolean> {
  return save({ exam_date: isoDate });
}
