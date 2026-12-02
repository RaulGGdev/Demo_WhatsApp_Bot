/** Structured error log. Only the event name and error class are logged: never tokens, phone numbers or user text. */
export function logError(event: string, err: unknown, extra: Record<string, string | number> = {}): void {
  const errorName = err instanceof Error ? err.name : typeof err;
  console.error(JSON.stringify({ level: "error", event, errorName, ...extra }));
}
