/**
 * The phone's page of a phone remote, at `/remote`, with the link's secret in the URL fragment
 * (`/remote#1.…`), which browsers never send to the server. Kept free of imports so `main.ts` and
 * the storage scope can ask before anything else loads.
 */
export const REMOTE_PATH = '/remote'

export function isRemotePage(
  loc: Pick<Location, 'pathname'> | undefined = typeof location !== 'undefined' ? location : undefined,
): boolean {
  if (!loc) return false
  if (typeof window !== 'undefined' && (window as { electronAPI?: unknown }).electronAPI !== undefined) return false
  return loc.pathname === REMOTE_PATH || loc.pathname === `${REMOTE_PATH}/`
}
