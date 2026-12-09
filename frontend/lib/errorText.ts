/**
 * The text of a caught error, as the code that threw it wrote it. The API clients put the HTTP
 * status in their messages, which says enough, so failures are shown as they are, not reworded.
 */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
