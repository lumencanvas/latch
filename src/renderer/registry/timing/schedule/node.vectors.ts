/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

/** Frames at these instants (`Date.now()`), on these controls and wired inputs. */
const at = (instants: number[], controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}): Step[] =>
  instants.map((dateNow) => ({ inputs, controls, dateNow }))

/** `n` instants `dt` ms apart from `from`. */
const every = (from: number, dt: number, n: number) => Array.from({ length: n }, (_, i) => from + i * dt)

const MIN = 60_000
const HOUR = 60 * MIN
// The vector grid records in its machine's zone, so the sequences run long enough to pass each
// time of day wherever that is; services.test.ts has Schedule in chosen zones.
/** Fri 11 Dec 2026, 00:00 UTC: a weekend follows. */
const FRI = Date.UTC(2026, 11, 11)

export default defineVectors({
  sequences: [
    // The default, every day at 09:00, over two days: fires once each morning, says when next.
    at(every(FRI, 30 * MIN, 100)),
    // Several times, with seconds and am/pm, on weekdays then on weekends.
    at(every(FRI, 3 * HOUR, 40), { times: '6:30 pm, 07:00:30, 12 am', days: 'weekdays' }),
    at(every(FRI, 3 * HOUR, 40), { times: '18:30;7:00', days: 'weekends' }),
    // Times that aren't, then fixed; an unknown mode and days are the defaults.
    [
      ...at([FRI], { times: '25:00' }),
      ...at([FRI + MIN], { times: '9:5' }),
      ...at([FRI + 2 * MIN], { times: ' , ' }),
      ...at([FRI + 3 * MIN], { times: '12 pm' }),
      ...at([FRI + 4 * MIN], { mode: 'banana', days: 'banana', times: '0 am' }),
      ...at([FRI + 5 * MIN], { mode: 'banana', days: 'banana', times: 5 }),
    ],
    // A setting changing in the frame it fires still fires (the time was worked out before).
    [...at(every(FRI, 6 * HOUR, 4), { times: '00:00, 06:00, 12:00, 18:00' }), ...at(every(FRI + 24 * HOUR, 6 * HOUR, 4), { times: '03:00, 09:00, 15:00, 21:00' })],
    // Sunset in London half an hour early, sunrise in Sydney, and the far side of the date line.
    at(every(FRI, 2 * HOUR, 40), { mode: 'sun', event: 'sunset', offset: -30, latitude: 51.5, longitude: -0.13 }),
    at(every(FRI, 2 * HOUR, 20), { mode: 'sun', event: 'sunrise', latitude: -33.87, longitude: 151.21, days: 'weekends' }),
    at(every(FRI, 6 * HOUR, 8), { mode: 'sun', event: 'sunset', offset: 900, latitude: -41.3, longitude: 180 }),
    // Polar night and the poles; wired places (text, out of range) win over the controls.
    at([FRI, Date.UTC(2026, 5, 21)], { mode: 'sun', event: 'sunrise', latitude: 78.2, longitude: 15.6 }),
    at([FRI], { mode: 'sun', event: 'sunrise', latitude: 90, longitude: 0 }),
    at([FRI], { mode: 'sun', event: 'sunset', latitude: -90, longitude: 0 }),
    at(every(FRI, 6 * HOUR, 3), { mode: 'sun', latitude: 0, longitude: 0 }, { latitude: '59.9', longitude: '10.75' }),
    at(every(FRI, 6 * HOUR, 3), { mode: 'sun', latitude: 0, longitude: 0, offset: 'x' }, { latitude: 120, longitude: -400 }),
    // Cron: every quarter hour, seconds, weekly, the last day, the fifth Friday, a nickname,
    // day-of-month OR day-of-week, padding.
    at(every(FRI, 7 * MIN, 20), { mode: 'cron', cron: '*/15 * * * *' }),
    at(every(FRI, 400, 8), { mode: 'cron', cron: '*/2 * * * * *' }),
    ...['0 9 * * 1', '0 0 L * *', '0 0 * * 5#5', '@daily', '0 0 29 2 1', '  0 * * * *  ', '0 0 1 1 *', '0 9 15 3 *', '30 2 * * *', '0 12 * * 6,0'].map((cron) =>
      at(every(FRI, 9 * HOUR, 3), { mode: 'cron', cron }),
    ),
    // Patterns croner can't read, an empty one, and one that never fires.
    ...['bad', '60 * * * *', '* * * * * * *', '0 0 31 2 * 2030', '', '0 0 30 2 *'].map((cron) => at([FRI], { mode: 'cron', cron })),
    // Enabled: the control, then a wire (which wins); off says so, and on works it out again.
    [
      ...at([FRI], { enabled: false }),
      ...at([FRI + HOUR], { enabled: true }),
      ...at([FRI + 2 * HOUR], { enabled: true }, { enabled: 0 }),
      ...at([FRI + 3 * HOUR], { enabled: false }, { enabled: 'x' }),
      ...at([FRI + 4 * HOUR], { enabled: false }, { enabled: null }),
      ...at([FRI + 5 * HOUR], { enabled: 'false' }),
    ],
    // Next is today, tomorrow, a weekday, a date, a date next year.
    at([Date.UTC(2026, 11, 30, 12), Date.UTC(2026, 11, 31, 12), Date.UTC(2027, 0, 1, 12)], { times: '09:00:01' }),
    at([Date.UTC(2026, 11, 16, 12)], { mode: 'cron', cron: '0 9 * 2 *' }),
    at([Date.UTC(2026, 6, 16, 12)], { mode: 'cron', cron: '0 9 * 12 *' }),
  ],
})
