/**
 * Render 3D's Enter VR and Enter AR, without three.js. A headset gives a session only to a page that
 * asks inside the click, so what asks (xrSession.ts) puts itself here as it loads, with the engine.
 * Before that nothing has played, and there's no scene to enter.
 */
import type { XRMode } from './xrSession'

type Enter = (nodeId: string, mode: XRMode) => string | Promise<string>

let entry: Enter | null = null
export function setXREntry(enter: Enter): void {
  entry = enter
}

export const enterXR: Enter = (nodeId, mode) =>
  entry ? entry(nodeId, mode) : import('./xrSession').then((m) => m.enterXR(nodeId, mode))
