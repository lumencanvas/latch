//! `new Intl.NumberFormat(locale, { style, currency, minimumFractionDigits: d,
//! maximumFractionDigits: d }).format(x)`, the one shape Format Number builds.

use fixed_decimal::{Decimal, SignedRoundingMode, UnsignedRoundingMode};
use icu_decimal::{DecimalFormatter, DecimalFormatterPreferences};
use icu_experimental::dimension::currency::CurrencyType;
use icu_experimental::dimension::provider::currency::essentials::CurrencyEssentialsV1;
use icu_experimental::dimension::provider::currency::symbols::{CurrencySymbolWidth, CurrencySymbolsV1};
use icu_experimental::dimension::provider::percent::DecimalPercentV1;
use icu_experimental::provider::Baked;
use icu_locale::Locale;
use icu_properties::props::GeneralCategory;
use icu_properties::{CodePointMapData, CodePointMapDataBorrowed};
use icu_provider::prelude::*;
use writeable::Writeable;

/// Each character's general category (Unicode's, compiled in).
const GC: CodePointMapDataBorrowed<'static, GeneralCategory> = CodePointMapData::new();

/// Format Number's styles.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Style {
    Decimal,
    Percent,
    Currency,
}

enum Kind {
    Decimal,
    Percent(DataResponse<DecimalPercentV1>),
    Currency { essentials: DataResponse<CurrencyEssentialsV1>, symbol: String, letters: (bool, bool) },
}

/// A formatter, built once per set of options as the node caches its `Intl.NumberFormat`.
pub struct NumberFormat {
    decimal: DecimalFormatter,
    kind: Kind,
    digits: i16,
    /// The minus sign's text either side of a number (`-`, `\u{61c}-`, `−`).
    minus: (String, String),
    nan: String,
    infinity: String,
}

impl NumberFormat {
    /// `new Intl.NumberFormat(locale, …)` for `locale` already resolved ([`crate::resolve`]) and
    /// `digits` fraction digits (0 to 20).
    ///
    /// # Errors
    /// V8's message for a currency code that isn't three letters (`Invalid currency code : x`),
    /// or ICU4X's when its data fails to load.
    pub fn new(locale: &Locale, style: Style, currency: &str, digits: u8) -> Result<Self, String> {
        let decimal = DecimalFormatter::try_new(DecimalFormatterPreferences::from(locale), Default::default())
            .map_err(|e| e.to_string())?;
        let id_locale = DataLocale::from(locale);
        let request = DataRequest { id: DataIdentifierBorrowed::for_locale(&id_locale), ..Default::default() };
        let kind = match style {
            Style::Decimal => Kind::Decimal,
            Style::Percent => Kind::Percent(Baked.load(request).map_err(|e| e.to_string())?),
            Style::Currency => {
                if currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_alphabetic()) {
                    return Err(format!("Invalid currency code : {currency}"));
                }
                let code = currency.to_ascii_uppercase();
                let currency_type =
                    CurrencyType::try_from_str(&code.to_ascii_lowercase()).map_err(|e| e.to_string())?;
                let essentials = Baked.load(request).map_err(|e| e.to_string())?;
                let mut buffer = Default::default();
                let attributes =
                    CurrencySymbolsV1::make_attributes(currency_type, CurrencySymbolWidth::Short, &mut buffer);
                let symbol: Option<DataResponse<CurrencySymbolsV1>> = Baked
                    .load(DataRequest {
                        id: DataIdentifierBorrowed::for_marker_attributes_and_locale(attributes, &id_locale),
                        // A currency without a symbol here is normal: it shows its code.
                        metadata: {
                            let mut m = DataRequestMetadata::default();
                            m.silent = true;
                            m
                        },
                    })
                    .allow_identifier_not_found()
                    .map_err(|e| e.to_string())?;
                let (symbol, letters) = match symbol.as_ref().map(|s| s.payload.get()) {
                    Some(s) if !s.as_str().is_empty() => {
                        (s.as_str().to_owned(), (s.starts_with_letter(), s.ends_with_letter()))
                    }
                    _ => (code, (true, true)),
                };
                Kind::Currency { essentials, symbol, letters }
            }
        };
        let one = decimal.format(&Decimal::from(1)).write_to_string().into_owned();
        let minus_one = decimal.format(&Decimal::from(-1)).write_to_string().into_owned();
        let at = minus_one.find(&one).unwrap_or(0);
        let minus = (minus_one[..at].to_owned(), minus_one[at + one.len()..].to_owned());
        let nan = crate::lookup(&crate::data().nan, locale).unwrap_or("NaN").to_owned();
        let infinity = crate::lookup(&crate::data().infinity, locale).unwrap_or("∞").to_owned();
        Ok(NumberFormat { decimal, kind, digits: i16::from(digits), minus, nan, infinity })
    }

    /// `format(x)`.
    #[must_use]
    pub fn format(&self, x: f64) -> String {
        // NaN has no sign; -0 and anything that rounds to zero keep theirs ("-0").
        let negative = !x.is_nan() && x.is_sign_negative();
        let scale = if matches!(self.kind, Kind::Percent(_)) { 2 } else { 0 };
        let body = if x.is_nan() {
            self.nan.clone()
        } else if x.is_infinite() {
            self.infinity.clone()
        } else {
            let mut d = shortest(x.abs());
            d.multiply_pow10(scale);
            // Shifted, a fraction keeps the zeros it had before its point (`037`).
            d.absolute.trim_start();
            d.round_with_mode(-self.digits, SignedRoundingMode::Unsigned(UnsignedRoundingMode::HalfExpand));
            d.absolute.pad_end(-self.digits);
            self.decimal.format(&d).write_to_string().into_owned()
        };
        let signed = |s: String| if negative { format!("{}{s}{}", self.minus.0, self.minus.1) } else { s };
        match &self.kind {
            Kind::Decimal => signed(body),
            Kind::Percent(p) => {
                let p = p.payload.get();
                if negative {
                    p.signed_pattern.interpolate((body.as_str(), &*p.minus_sign)).write_to_string().into_owned()
                } else {
                    p.unsigned_pattern.interpolate([body.as_str()]).write_to_string().into_owned()
                }
            }
            Kind::Currency { essentials, symbol, letters } => {
                let e = essentials.payload.get();
                // ICU puts a space between a code and the number only where the number's end next to
                // it is a decimal digit (`[:digit:]`, Nd): `ABC 1`, but `ABC∞`, and `ABC一` in
                // hanidec, whose digits are letters. `starts` is for a code after the number.
                let nd = |c: Option<char>| c.is_some_and(|c| GC.get(c) == GeneralCategory::DecimalNumber);
                let (starts, ends) = (letters.0 && nd(body.chars().last()), letters.1 && nd(body.chars().next()));
                if negative && let Some(p) = e.get_negative(starts, ends) {
                    return p.interpolate((body.as_str(), symbol.as_str())).write_to_string().into_owned();
                }
                signed(
                    e.get_positive(starts, ends)
                        .interpolate((body.as_str(), symbol.as_str()))
                        .write_to_string()
                        .into_owned(),
                )
            }
        }
    }
}

/// The shortest decimal that reads back as `x` (finite, not negative), as JavaScript prints it:
/// ICU starts from the same digits (`1.2345678901234568e20`, where Rust's shortest ends in 7).
fn shortest(x: f64) -> Decimal {
    let mut buffer = ryu_js::Buffer::new();
    let text = buffer.format_finite(x);
    let (mantissa, exponent) = match text.split_once('e') {
        Some((m, e)) => (m, e.trim_start_matches('+').parse::<i16>().expect("an exponent")),
        None => (text, 0),
    };
    let mut d: Decimal = mantissa.parse().expect("ryu-js prints a decimal");
    d.multiply_pow10(exponent);
    d.absolute.trim_start();
    d
}
