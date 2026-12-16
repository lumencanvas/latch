// The frame's clock, random source and time zone in a QuickJS runtime that runs node code or a
// library on them: `Math.random`, `Date.now`, `performance.now`, `new Date()`, and Date's local
// time. Evaluated for its effect by host.rs, which gives it `host`, Rust functions on the frame's
// context; the date arithmetic is latch_value::date's, which is checked against V8's.
//
// QuickJS's own local time reads the system's zone through localtime_r, in whole minutes and
// with its own reading of the hour a clock change skips; V8 reads the page's zone through ICU.
// Here it is the zone of the engine's clock, as Ctx::time_zone has it. One argument (a time value,
// a Date, a string) still goes to QuickJS's Date, so `Date.parse` and `new Date(string)` read a
// string without an offset in the system's zone: the same zone, except under a replay's clock.
/* eslint-disable-next-line @typescript-eslint/no-unused-expressions -- QuickJS evaluates this file for its value */
(function (host) {
  'use strict'

  Math.random = () => host.random()
  globalThis.performance = { now: () => host.performanceNow() }

  // What the methods below call, taken now: node code may replace any of these later, and the
  // browser's Date doesn't notice. (So no spreading, `.call` or array methods in them either.)
  const NativeDate = globalThis.Date
  const proto = NativeDate.prototype
  const { apply, construct } = Reflect
  const define = Object.defineProperty
  const trunc = Math.trunc
  const { valueOf, setTime: nativeSetTime } = proto
  const timeOf = (date) => apply(valueOf, date, [])
  const setTime = (date, t) => apply(nativeSetTime, date, [t])

  // Arguments as numbers, at most `n` of them, converted in order (as `+x`: a BigInt or a Symbol
  // throws, as ToNumber does).
  const numbers = (args, n) => {
    const out = []
    for (let i = 0; i < args.length && i < n; i++) out[i] = +args[i]
    return out
  }

  // `new Date()` is the frame's now (host.newDate: V8 reads it without Date.now, which a replay
  // allows for, see Clock::new_date); `new Date(y, m, …)` is local time; one argument (a time
  // value, a Date, a string) is QuickJS's. As a function, Date() is the frame's now as text.
  const Date = function Date(...args) {
    if (new.target === undefined) return host.dateString(host.newDate(), 0)
    if (args.length === 1) return construct(NativeDate, args, new.target)
    const value = args.length === 0 ? host.newDate() : host.newLocal(numbers(args, 7))
    return construct(NativeDate, [value], new.target)
  }
  define(Date, 'length', { value: 7 })
  define(Date, 'prototype', { value: proto, writable: false, enumerable: false, configurable: false })
  define(proto, 'constructor', { value: Date, writable: true, enumerable: false, configurable: true })
  const statics = { now: () => host.dateNow(), parse: NativeDate.parse, UTC: NativeDate.UTC }
  for (const name of ['now', 'parse', 'UTC']) {
    define(Date, name, { value: statics[name], writable: true, enumerable: false, configurable: true })
  }

  // A method of Date.prototype: named, not a constructor, not enumerable.
  const method = (name, length, f) => {
    const m = { [name](...args) { return f(timeOf(this), args, this) } }[name]
    define(m, 'length', { value: length })
    define(proto, name, { value: m, writable: true, enumerable: false, configurable: true })
  }

  // Getters, in the order host.localField numbers them.
  const GETTERS = ['getFullYear', 'getMonth', 'getDate', 'getHours', 'getMinutes', 'getSeconds', 'getMilliseconds', 'getDay']
  GETTERS.forEach((name, i) => method(name, 0, (t) => host.localField(t, i)))
  method('getYear', 0, (t) => host.localField(t, 0) - 1900)
  method('getTimezoneOffset', 0, (t) => host.timezoneOffset(t))

  // Setters, in the order host.setLocal numbers them (latch_value::date::Setter::ALL), with the
  // arguments each reads.
  const SETTERS = [['setMilliseconds', 1], ['setSeconds', 2], ['setMinutes', 3], ['setHours', 4], ['setDate', 1], ['setMonth', 2], ['setFullYear', 3]]
  const FULL_YEAR = 6
  SETTERS.forEach(([name, n], i) => method(name, n, (t, args, date) => setTime(date, host.setLocal(t, i, numbers(args, n)))))
  // Annex B: two-digit years are 1900–1999.
  method('setYear', 1, (t, args, date) => {
    const y = +args[0]
    if (y !== y) return setTime(date, NaN)
    const whole = trunc(y)
    return setTime(date, host.setLocal(t, FULL_YEAR, [whole >= 0 && whole <= 99 ? 1900 + whole : y]))
  })

  // As V8 writes them, without the zone's name V8 puts in brackets (it comes from ICU).
  method('toString', 0, (t) => host.dateString(t, 0))
  method('toDateString', 0, (t) => host.dateString(t, 1))
  method('toTimeString', 0, (t) => host.dateString(t, 2))

  // The locale strings keep QuickJS's layout (12/16/2026, 02:30:00 AM), in the frame's zone; V8's
  // come from ICU and the page's locale, the plan's open question.
  method('toLocaleString', 0, (t) => host.localeString(t, 3))
  method('toLocaleDateString', 0, (t) => host.localeString(t, 1))
  method('toLocaleTimeString', 0, (t) => host.localeString(t, 2))

  globalThis.Date = Date
})
