/** The browser's `Intl` as the data nodes use it: numbers as text, and text in order. */

export interface NumberStyle {
  /** `decimal`, `percent` or `currency`. */
  style: string
  /** An ISO 4217 code, for `currency`. */
  currency: string
  /** 0 to 20. */
  decimals: number
  /** A BCP 47 tag; '' is the browser's. */
  locale: string
}

/** A formatter for `s`. Throws as `Intl` does on a bad locale or currency. */
export function numberFormat({ style, currency, decimals, locale }: NumberStyle): Intl.NumberFormat {
  const options: Intl.NumberFormatOptions = { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
  if (style === 'percent') {
    options.style = 'percent'
  } else if (style === 'currency') {
    options.style = 'currency'
    options.currency = currency
  }
  return new Intl.NumberFormat(locale || undefined, options)
}

/** How text is compared, in the browser's locale: `natural` puts item2 before item10, whatever the case. */
export const collators = {
  plain: new Intl.Collator(),
  natural: new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }),
  numeric: new Intl.Collator(undefined, { numeric: true }),
}

/** `texts` in order, as their indices. */
export function orderOf(texts: string[], by: keyof typeof collators, descending: boolean): number[] {
  const sign = descending ? -1 : 1
  return texts.map((_, i) => i).sort((a, b) => sign * collators[by].compare(texts[a], texts[b]))
}
