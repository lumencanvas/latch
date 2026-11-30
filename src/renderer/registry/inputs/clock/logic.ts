/** Clock arithmetic (1.3), pure for tests. */

export interface ClockParts {
  hour: number
  minute: number
  second: number
  /** 0 = Sunday … 6 = Saturday, as JavaScript counts. */
  weekday: number
  day: number
  /** 1–12. */
  month: number
  year: number
  /** How far through the day, 0 at midnight to 1. */
  dayPhase: number
}

export function clockParts(d: Date): ClockParts {
  const seconds = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000
  return {
    hour: d.getHours(),
    minute: d.getMinutes(),
    second: d.getSeconds(),
    weekday: d.getDay(),
    day: d.getDate(),
    month: d.getMonth() + 1,
    year: d.getFullYear(),
    dayPhase: seconds / 86400,
  }
}
