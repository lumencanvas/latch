//! `new Intl.Collator(locale)` and `new Intl.Collator(locale, { numeric: true, sensitivity:
//! 'base' })`, the two Array Sort builds, and `{ numeric: true }` alone.

use core::cmp::Ordering;
use icu_collator::options::{CollatorOptions, Strength};
use icu_collator::preferences::CollationNumericOrdering;
use icu_collator::{Collator as IcuCollator, CollatorBorrowed, CollatorPreferences};
use icu_locale::Locale;

/// A collator for a resolved locale ([`crate::resolve`]).
pub struct Collator(CollatorBorrowed<'static>);

impl Collator {
    /// `natural`: `{ numeric: true, sensitivity: 'base' }` (`item2` before `item10`, case and
    /// accents ignored); otherwise the defaults (sensitivity `variant`, ICU's tertiary strength).
    ///
    /// # Panics
    /// If ICU4X's compiled data has no root collation, which it always has.
    #[must_use]
    pub fn new(locale: &Locale, natural: bool) -> Self {
        let mut prefs = CollatorPreferences::from(locale);
        let mut options = CollatorOptions::default();
        if natural {
            prefs.numeric_ordering = Some(CollationNumericOrdering::True);
            options.strength = Some(Strength::Primary);
        }
        Collator(IcuCollator::try_new(prefs, options).expect("ICU4X's compiled collation data"))
    }

    /// `{ numeric: true }`: digits compared by their value (`f2` before `f10`), the rest as the
    /// defaults (`localeCompare(b, undefined, { numeric: true })`).
    ///
    /// # Panics
    /// If ICU4X's compiled data has no root collation, which it always has.
    #[must_use]
    pub fn numeric(locale: &Locale) -> Self {
        let mut prefs = CollatorPreferences::from(locale);
        prefs.numeric_ordering = Some(CollationNumericOrdering::True);
        Collator(IcuCollator::try_new(prefs, CollatorOptions::default()).expect("ICU4X's compiled collation data"))
    }

    /// `compare(a, b)`.
    #[must_use]
    pub fn compare(&self, a: &str, b: &str) -> Ordering {
        self.0.compare(a, b)
    }
}
