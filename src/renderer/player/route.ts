/**
 * The standalone player (roadmap decision 8′) runs at `/play`, with the flow in the URL fragment
 * (`/play#1.…`), which browsers never send to the server. Web only: the desktop app has no player
 * route. Kept free of imports so `main.ts` and the storage scope can ask before anything else loads.
 */
export const PLAYER_PATH = '/play'

export function isPlayerPage(
  loc: Pick<Location, 'pathname'> | undefined = typeof location !== 'undefined' ? location : undefined,
): boolean {
  if (!loc) return false
  if (typeof window !== 'undefined' && (window as { electronAPI?: unknown }).electronAPI !== undefined) return false
  return loc.pathname === PLAYER_PATH || loc.pathname === `${PLAYER_PATH}/`
}
