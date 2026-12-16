// The entry of cron.js: the app's src/renderer/services/time/cron.ts and croner, bundled for
// cron.rs to run in QuickJS, where Date is the frame's (clock.js). Leaves what cron.rs calls on
// `globalThis.__latchCron`. tests/unit/native/bundles.test.ts builds the bundle
// (`npm run native:bundles`) and fails while the one checked in is out of date.
import { cronNext } from '@/services/time/cron'

globalThis.__latchCron = {
  // The first time `pattern` fires after `from` (ms), in ms, or null; throws croner's error.
  next: (pattern, from) => {
    const at = cronNext(pattern, new Date(from))
    return at === null ? null : at.getTime()
  },
}
