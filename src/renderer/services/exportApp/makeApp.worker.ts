/** Makes one app beside the page (`makeApp.ts`): `AppMaker` in `index.ts` asks. */
import { makeApp, type AppOrder } from './makeApp'

self.onmessage = async ({ data: { id, order } }: MessageEvent<{ id: number; order: AppOrder }>) => {
  try {
    self.postMessage({ id, app: await makeApp(order) })
  } catch (e) {
    self.postMessage({ id, failed: e instanceof Error ? e.message : String(e) })
  }
}
