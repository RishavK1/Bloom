/**
 * Keep one key for an unchanged payload after an ambiguous network failure.
 * A new intent gets a new key; callers clear the key only after confirmation.
 */
export function submissionKey(
  previous: { payload: string; id: string } | null,
  payload: string,
  uuid: () => string = () => crypto.randomUUID(),
): { payload: string; id: string } {
  return previous?.payload === payload ? previous : { payload, id: uuid() };
}
