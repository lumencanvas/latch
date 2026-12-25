/**
 * A relay that refuses a connection's token answers its HELLO with ERROR 300 (bad token) or 302
 * (expired), and `@clasp-to/core` (4.4.0 on) rejects `connect()` with that error:
 * `CLASP error 300: <the relay's message>`. Trying again would be refused every time, so the
 * connection stops and shows the error until its token (or URL) changes or it's connected again.
 */
export function isTokenRefused(message: string): boolean {
  return message.startsWith('CLASP error 300:') || message.startsWith('CLASP error 302:')
}
