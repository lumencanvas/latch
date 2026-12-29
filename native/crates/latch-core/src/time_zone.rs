//! Time zones for `Date`'s local time: the IANA database through jiff, with `Date`'s rules
//! ([`Zone`]) and ICU's names.

use std::sync::LazyLock;

use latch_value::date::Zone;

/// A time zone from the IANA database, with `Date`'s rules for local time ([`Zone`]).
///
/// The database is the system's copy (one built in where there is none, as on Windows), which the
/// OS keeps current. A browser takes the zone's name from the system too, but its rules from its
/// own copy (ICU's), so where the two are different releases the local times of a zone whose
/// rules changed differ: in tzdata 2026f Morocco leaves +01 in September 2026, in Node 22's ICU
/// (tz 2025b) it doesn't. The native runtime keeps the system's, the newer rules.
#[derive(Clone, Debug)]
pub struct TimeZone(jiff::tz::TimeZone);

impl TimeZone {
    /// The system's zone (`TZ` first, as Node and the browsers read it), looked up once.
    pub fn system() -> &'static TimeZone {
        static SYSTEM: LazyLock<TimeZone> = LazyLock::new(|| TimeZone(jiff::tz::TimeZone::system()));
        &SYSTEM
    }

    /// The zone named `name` (`Europe/Paris`), if the database has it. A name the database leaves
    /// out but ICU still uses (`Asia/Katmandu`, which V8 reports where Kathmandu's clocks are) is
    /// read as the zone it links to ([`LINKS`]).
    pub fn named(name: &str) -> Option<TimeZone> {
        let get = |n: &str| jiff::tz::TimeZone::get(n).ok().map(TimeZone);
        get(name).or_else(|| LINKS.binary_search_by_key(&name, |&(link, _)| link).ok().and_then(|i| get(LINKS[i].1)))
    }

    /// UTC.
    pub fn utc() -> TimeZone {
        TimeZone(jiff::tz::TimeZone::UTC)
    }

    /// The database's name for it, when it has one.
    pub fn name(&self) -> Option<&str> {
        self.0.iana_name()
    }

    /// The offset at `utc_ms`, in jiff's range.
    fn offset_ms(&self, utc_ms: f64) -> f64 {
        let t = jiff::Timestamp::from_millisecond(utc_ms.floor() as i64).unwrap_or(jiff::Timestamp::UNIX_EPOCH);
        f64::from(self.0.to_offset(t).seconds()) * 1000.0
    }
}

/// 400 Gregorian years, after which the calendar repeats, weekdays and leap days included.
const CYCLE_MS: f64 = 146_097.0 * latch_value::date::MS_PER_DAY;

/// A time value moved into jiff's range (years ±9999), and how far it moved. Past the end, by
/// whole 400-year cycles: a zone's last rule (DST from the second Sunday of March) falls on the
/// same days there, as it keeps applying in V8. Before the start, to the start: the zone's
/// earliest offset (local mean time) holds for ever before it.
fn into_range(ms: f64) -> (f64, f64) {
    let (min, max) = (jiff::Timestamp::MIN.as_millisecond() as f64, jiff::Timestamp::MAX.as_millisecond() as f64);
    if ms > max {
        let shift = ((ms - max) / CYCLE_MS).ceil() * CYCLE_MS;
        (ms - shift, shift)
    } else if ms < min {
        (min, 0.0)
    } else {
        (ms, 0.0)
    }
}

impl Zone for TimeZone {
    fn offset_at(&self, utc_ms: f64) -> f64 {
        self.offset_ms(into_range(utc_ms).0)
    }

    fn to_utc(&self, local_ms: f64) -> f64 {
        // Moved so that a day later is still in range: the instant a local time names is less
        // than a day (any zone's offset) away from it.
        let (inside, shift) = into_range(local_ms + latch_value::date::MS_PER_DAY);
        let local_ms = local_ms - shift;
        if inside <= jiff::Timestamp::MIN.as_millisecond() as f64 {
            return local_ms - self.offset_at(local_ms);
        }
        self.to_utc_in_range(local_ms) + shift
    }
}

impl TimeZone {
    /// [`Zone::to_utc`] for a local time inside jiff's years: a time a change skips (a gap) moves
    /// forward by the change, one it repeats (an overlap) is the earlier, as `Date` does.
    fn to_utc_in_range(&self, local_ms: f64) -> f64 {
        let f = latch_value::date::fields(local_ms);
        // Out of range as `i16` saturates, which `DateTime::new` refuses.
        let civil = jiff::civil::DateTime::new(
            f.year as i16,
            (f.month + 1.0) as i8,
            f.date as i8,
            f.hours as i8,
            f.minutes as i8,
            f.seconds as i8,
            0,
        );
        // Within a day of the database's ends, the offset there.
        match civil.and_then(|c| self.0.to_ambiguous_timestamp(c).compatible()) {
            Ok(t) => t.as_millisecond() as f64 + f.ms,
            Err(_) => local_ms - self.offset_at(local_ms),
        }
    }
}

/// The names ICU reports for zones the IANA database keeps only as links, and what they link
/// to. A system may leave links out (Ubuntu 24.04 moved the old names, `Asia/Calcutta` and the
/// like, to its tzdata-legacy package), and a link holds just its target's rules, so a missing one
/// is read as its target. Derived from tzdata 2026f's `tzdata.zi` links and the zones Node 22's
/// ICU 77 lists (`Intl.supportedValuesOf('timeZone')`); sorted by name.
const LINKS: &[(&str, &str)] = &[
    ("Africa/Accra", "Africa/Abidjan"),
    ("Africa/Addis_Ababa", "Africa/Nairobi"),
    ("Africa/Asmera", "Africa/Nairobi"),
    ("Africa/Bamako", "Africa/Abidjan"),
    ("Africa/Bangui", "Africa/Lagos"),
    ("Africa/Banjul", "Africa/Abidjan"),
    ("Africa/Blantyre", "Africa/Maputo"),
    ("Africa/Brazzaville", "Africa/Lagos"),
    ("Africa/Bujumbura", "Africa/Maputo"),
    ("Africa/Conakry", "Africa/Abidjan"),
    ("Africa/Dakar", "Africa/Abidjan"),
    ("Africa/Dar_es_Salaam", "Africa/Nairobi"),
    ("Africa/Djibouti", "Africa/Nairobi"),
    ("Africa/Douala", "Africa/Lagos"),
    ("Africa/Freetown", "Africa/Abidjan"),
    ("Africa/Gaborone", "Africa/Maputo"),
    ("Africa/Harare", "Africa/Maputo"),
    ("Africa/Kampala", "Africa/Nairobi"),
    ("Africa/Kigali", "Africa/Maputo"),
    ("Africa/Kinshasa", "Africa/Lagos"),
    ("Africa/Libreville", "Africa/Lagos"),
    ("Africa/Lome", "Africa/Abidjan"),
    ("Africa/Luanda", "Africa/Lagos"),
    ("Africa/Lubumbashi", "Africa/Maputo"),
    ("Africa/Lusaka", "Africa/Maputo"),
    ("Africa/Malabo", "Africa/Lagos"),
    ("Africa/Maseru", "Africa/Johannesburg"),
    ("Africa/Mbabane", "Africa/Johannesburg"),
    ("Africa/Mogadishu", "Africa/Nairobi"),
    ("Africa/Niamey", "Africa/Lagos"),
    ("Africa/Nouakchott", "Africa/Abidjan"),
    ("Africa/Ouagadougou", "Africa/Abidjan"),
    ("Africa/Porto-Novo", "Africa/Lagos"),
    ("America/Anguilla", "America/Puerto_Rico"),
    ("America/Antigua", "America/Puerto_Rico"),
    ("America/Aruba", "America/Puerto_Rico"),
    ("America/Blanc-Sablon", "America/Puerto_Rico"),
    ("America/Buenos_Aires", "America/Argentina/Buenos_Aires"),
    ("America/Catamarca", "America/Argentina/Catamarca"),
    ("America/Cayman", "America/Panama"),
    ("America/Coral_Harbour", "America/Panama"),
    ("America/Cordoba", "America/Argentina/Cordoba"),
    ("America/Creston", "America/Phoenix"),
    ("America/Curacao", "America/Puerto_Rico"),
    ("America/Dominica", "America/Puerto_Rico"),
    ("America/Godthab", "America/Nuuk"),
    ("America/Grenada", "America/Puerto_Rico"),
    ("America/Guadeloupe", "America/Puerto_Rico"),
    ("America/Indianapolis", "America/Indiana/Indianapolis"),
    ("America/Jujuy", "America/Argentina/Jujuy"),
    ("America/Kralendijk", "America/Puerto_Rico"),
    ("America/Louisville", "America/Kentucky/Louisville"),
    ("America/Lower_Princes", "America/Puerto_Rico"),
    ("America/Marigot", "America/Puerto_Rico"),
    ("America/Mendoza", "America/Argentina/Mendoza"),
    ("America/Montserrat", "America/Puerto_Rico"),
    ("America/Nassau", "America/Toronto"),
    ("America/Port_of_Spain", "America/Puerto_Rico"),
    ("America/St_Barthelemy", "America/Puerto_Rico"),
    ("America/St_Kitts", "America/Puerto_Rico"),
    ("America/St_Lucia", "America/Puerto_Rico"),
    ("America/St_Thomas", "America/Puerto_Rico"),
    ("America/St_Vincent", "America/Puerto_Rico"),
    ("America/Tortola", "America/Puerto_Rico"),
    ("Antarctica/DumontDUrville", "Pacific/Port_Moresby"),
    ("Antarctica/McMurdo", "Pacific/Auckland"),
    ("Antarctica/Syowa", "Asia/Riyadh"),
    ("Arctic/Longyearbyen", "Europe/Berlin"),
    ("Asia/Aden", "Asia/Riyadh"),
    ("Asia/Bahrain", "Asia/Qatar"),
    ("Asia/Brunei", "Asia/Kuching"),
    ("Asia/Calcutta", "Asia/Kolkata"),
    ("Asia/Katmandu", "Asia/Kathmandu"),
    ("Asia/Kuala_Lumpur", "Asia/Singapore"),
    ("Asia/Kuwait", "Asia/Riyadh"),
    ("Asia/Muscat", "Asia/Dubai"),
    ("Asia/Phnom_Penh", "Asia/Bangkok"),
    ("Asia/Rangoon", "Asia/Yangon"),
    ("Asia/Saigon", "Asia/Ho_Chi_Minh"),
    ("Asia/Vientiane", "Asia/Bangkok"),
    ("Atlantic/Faeroe", "Atlantic/Faroe"),
    ("Atlantic/Reykjavik", "Africa/Abidjan"),
    ("Atlantic/St_Helena", "Africa/Abidjan"),
    ("Europe/Amsterdam", "Europe/Brussels"),
    ("Europe/Bratislava", "Europe/Prague"),
    ("Europe/Busingen", "Europe/Zurich"),
    ("Europe/Copenhagen", "Europe/Berlin"),
    ("Europe/Guernsey", "Europe/London"),
    ("Europe/Isle_of_Man", "Europe/London"),
    ("Europe/Jersey", "Europe/London"),
    ("Europe/Kiev", "Europe/Kyiv"),
    ("Europe/Ljubljana", "Europe/Belgrade"),
    ("Europe/Luxembourg", "Europe/Brussels"),
    ("Europe/Mariehamn", "Europe/Helsinki"),
    ("Europe/Monaco", "Europe/Paris"),
    ("Europe/Oslo", "Europe/Berlin"),
    ("Europe/Podgorica", "Europe/Belgrade"),
    ("Europe/San_Marino", "Europe/Rome"),
    ("Europe/Sarajevo", "Europe/Belgrade"),
    ("Europe/Skopje", "Europe/Belgrade"),
    ("Europe/Stockholm", "Europe/Berlin"),
    ("Europe/Vaduz", "Europe/Zurich"),
    ("Europe/Vatican", "Europe/Rome"),
    ("Europe/Zagreb", "Europe/Belgrade"),
    ("Indian/Antananarivo", "Africa/Nairobi"),
    ("Indian/Christmas", "Asia/Bangkok"),
    ("Indian/Cocos", "Asia/Yangon"),
    ("Indian/Comoro", "Africa/Nairobi"),
    ("Indian/Kerguelen", "Indian/Maldives"),
    ("Indian/Mahe", "Asia/Dubai"),
    ("Indian/Mayotte", "Africa/Nairobi"),
    ("Indian/Reunion", "Asia/Dubai"),
    ("Pacific/Enderbury", "Pacific/Kanton"),
    ("Pacific/Funafuti", "Pacific/Tarawa"),
    ("Pacific/Majuro", "Pacific/Tarawa"),
    ("Pacific/Midway", "Pacific/Pago_Pago"),
    ("Pacific/Ponape", "Pacific/Guadalcanal"),
    ("Pacific/Saipan", "Pacific/Guam"),
    ("Pacific/Truk", "Pacific/Port_Moresby"),
    ("Pacific/Wake", "Pacific/Tarawa"),
    ("Pacific/Wallis", "Pacific/Tarawa"),
];

#[cfg(test)]
mod tests {
    use super::*;
    use latch_value::date::{local_fields, new_local, timezone_offset};

    const HOUR: f64 = 3_600_000.0;

    #[test]
    fn local_times_across_new_york_s_changes_are_read_as_date_does() {
        let ny = TimeZone::named("America/New_York").expect("the system has a tz database");
        let at = |y, m, d, h, min| new_local(y, m, d, h, min, 0.0, 0.0, &ny);
        // 8 March 2026, 02:30 doesn't happen: it is 03:30 EDT (07:30 UTC).
        assert_eq!(at(2026.0, 2.0, 8.0, 2.0, 30.0), 1_772_955_000_000.0);
        assert_eq!(local_fields(at(2026.0, 2.0, 8.0, 2.0, 30.0), &ny).hours, 3.0);
        // 1 November 2026, 01:30 happens twice: the first, EDT (05:30 UTC).
        assert_eq!(at(2026.0, 10.0, 1.0, 1.0, 30.0), 1_793_511_000_000.0);
        // An hour later the clocks read 01:30 again, now EST.
        assert_eq!(local_fields(at(2026.0, 10.0, 1.0, 1.0, 30.0) + HOUR, &ny).hours, 1.0);
        // The last rule keeps going past the database's years, and local mean time before them.
        let july = new_local(20000.0, 6.0, 1.0, 12.0, 0.0, 0.0, 0.0, &ny);
        assert_eq!(timezone_offset(july, &ny), 240.0);
        assert_eq!(timezone_offset(-8.64e15, &ny), 296.0);
    }

    #[test]
    fn every_name_icu_reports_resolves_where_the_system_leaves_links_out() {
        assert!(LINKS.windows(2).all(|w| w[0].0 < w[1].0), "LINKS is sorted");
        for (link, target) in LINKS {
            assert!(TimeZone::named(target).is_some(), "{link} links to {target}, which the database lacks");
            assert!(TimeZone::named(link).is_some(), "{link}");
        }
        assert!(TimeZone::named("Mars/Olympus_Mons").is_none());
        assert_eq!(TimeZone::utc().offset_at(0.0), 0.0);
    }
}
