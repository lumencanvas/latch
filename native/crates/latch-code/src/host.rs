//! The frame's clock, random source and time zone in a runtime: [`install`] puts `clock.js` and
//! the Rust functions it calls into one (`Math.random`, `Date.now`, `performance.now`, `new
//! Date()` and Date's local time, on latch_value::date).
//!
//! QuickJS keeps the functions it's given for as long as the runtime lives, so they can't borrow
//! the frame's [`Ctx`]. [`scoped`] lends it to them for one call into the runtime, through a
//! thread-local pointer that is set only while that call runs and cleared when it returns or
//! unwinds. This is the crate's only `unsafe`.

use std::cell::Cell;
use std::ptr::NonNull;

use latch_core::Ctx;
use latch_value::date::{self, Setter, Shown};
use rquickjs::{Ctx as Js, Function, Object};

const CLOCK: &str = include_str!("clock.js");

/// Give the runtime of `js` the frame's clock, random source and zone (`clock.js`). Its functions
/// read the context [`scoped`] lends, so the runtime must only run inside it.
pub fn install(js: &Js<'_>) -> rquickjs::Result<()> {
    let host = Object::new(js.clone())?;
    host.set("random", Function::new(js.clone(), random)?)?;
    host.set("dateNow", Function::new(js.clone(), date_now)?)?;
    host.set("newDate", Function::new(js.clone(), new_date)?)?;
    host.set("performanceNow", Function::new(js.clone(), performance_now)?)?;
    host.set("localField", Function::new(js.clone(), local_field)?)?;
    host.set("timezoneOffset", Function::new(js.clone(), timezone_offset)?)?;
    host.set("newLocal", Function::new(js.clone(), new_local)?)?;
    host.set("setLocal", Function::new(js.clone(), set_local)?)?;
    host.set("dateString", Function::new(js.clone(), date_string)?)?;
    host.set("localeString", Function::new(js.clone(), locale_string)?)?;
    let clock: Function = js.eval(CLOCK)?;
    clock.call((host,))
}

thread_local! {
    static CURRENT: Cell<Option<NonNull<Ctx<'static>>>> = const { Cell::new(None) };
}

/// Run `f` with `ctx` lent to the functions [`install`] gives a runtime.
pub fn scoped<R>(ctx: &mut Ctx<'_>, f: impl FnOnce() -> R) -> R {
    struct Restore(Option<NonNull<Ctx<'static>>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            CURRENT.with(|c| c.set(self.0));
        }
    }
    // The lifetime is erased here and never handed out: the functions below return owned values
    // (numbers, strings) and borrow nothing from the context past their call, which is made only
    // while `f` runs (the borrow of `ctx` outlives it).
    let lent = NonNull::from(ctx).cast::<Ctx<'static>>();
    let _restore = Restore(CURRENT.with(|c| c.replace(Some(lent))));
    f()
}

/// Call `f` on the lent context; `None` outside [`scoped`].
pub(crate) fn with<R>(f: impl FnOnce(&mut Ctx<'static>) -> R) -> Option<R> {
    // Taken while in use, so a nested call can't make a second `&mut` to it.
    let p = CURRENT.with(Cell::take)?;
    struct Put(NonNull<Ctx<'static>>);
    impl Drop for Put {
        fn drop(&mut self) {
            CURRENT.with(|c| c.set(Some(self.0)));
        }
    }
    let put = Put(p);
    // SAFETY: `p` came from a `&mut Ctx` that `scoped` holds borrowed for as long as the pointer is
    // set, and no other reference to it is live while `f` runs: `scoped`'s closure doesn't have
    // the context, and the pointer is out of the cell until `put` puts it back.
    let ctx = unsafe { &mut *put.0.as_ptr() };
    Some(f(ctx))
}

// What clock.js calls. Outside a frame, which can't happen (the runtime only runs inside
// [`scoped`]), a number is NaN and a string empty.

/// `Math.random()` from the frame's source.
fn random() -> f64 {
    with(|c| c.random()).unwrap_or(f64::NAN)
}

fn date_now() -> f64 {
    with(|c| c.date_now()).unwrap_or(f64::NAN)
}

/// What `new Date()` and `Date()` read.
fn new_date() -> f64 {
    with(|c| c.new_date()).unwrap_or(f64::NAN)
}

fn performance_now() -> f64 {
    with(|c| c.performance_now()).unwrap_or(f64::NAN)
}

/// Field `i` of a time value in the frame's zone, in clock.js's order: year, month, date, hours,
/// minutes, seconds, milliseconds, weekday.
fn local_field(t: f64, i: u32) -> f64 {
    with(|c| {
        let f = date::local_fields(t, c.time_zone());
        [f.year, f.month, f.date, f.hours, f.minutes, f.seconds, f.ms, f.weekday].get(i as usize).copied()
    })
    .flatten()
    .unwrap_or(f64::NAN)
}

fn timezone_offset(t: f64) -> f64 {
    with(|c| date::timezone_offset(t, c.time_zone())).unwrap_or(f64::NAN)
}

/// `new Date(y, m, …)`, from two to seven numbers.
fn new_local(args: Vec<f64>) -> f64 {
    let arg = |i: usize, unset: f64| args.get(i).copied().unwrap_or(unset);
    with(|c| {
        let (y, m, d, h) = (arg(0, f64::NAN), arg(1, f64::NAN), arg(2, 1.0), arg(3, 0.0));
        date::new_local(y, m, d, h, arg(4, 0.0), arg(5, 0.0), arg(6, 0.0), c.time_zone())
    })
    .unwrap_or(f64::NAN)
}

/// Setter `i` of [`Setter::ALL`] on time value `t`, with its arguments as numbers.
fn set_local(t: f64, i: u32, args: Vec<f64>) -> f64 {
    let Some(&setter) = Setter::ALL.get(i as usize) else { return f64::NAN };
    let args = &args[..args.len().min(setter.arity())];
    with(|c| date::set_local(t, setter, args, c.time_zone())).unwrap_or(f64::NAN)
}

/// `toString()` (0), `toDateString()` (1) or `toTimeString()` (2).
fn date_string(t: f64, shown: u32) -> String {
    let shown = match shown {
        1 => Shown::Date,
        2 => Shown::Time,
        _ => Shown::DateAndTime,
    };
    with(|c| date::to_date_string(t, shown, c.time_zone())).unwrap_or_default()
}

/// `toLocaleDateString()` (1), `toLocaleTimeString()` (2) or `toLocaleString()` (3) as QuickJS
/// lays them out (`12/16/2026, 02:30:00 AM`), in the frame's zone.
fn locale_string(t: f64, part: u32) -> String {
    if t.is_nan() {
        return "Invalid Date".into();
    }
    let Some(f) = with(|c| date::local_fields(t, c.time_zone())) else { return String::new() };
    let year = if f.year < 0.0 { format!("-{:04}", -f.year) } else { format!("{:04}", f.year) };
    let day = format!("{:02}/{:02}/{year}", f.month + 1.0, f.date);
    let hour12 = (f.hours + 11.0) % 12.0 + 1.0;
    let noon = if f.hours < 12.0 { 'A' } else { 'P' };
    let time = format!("{hour12:02}:{:02}:{:02} {noon}M", f.minutes, f.seconds);
    match part {
        1 => day,
        2 => time,
        _ => format!("{day}, {time}"),
    }
}
