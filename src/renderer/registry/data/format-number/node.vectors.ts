/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const VALUES = [0, 1234.5678, -0.37, 1e21, 1.005, NaN, Infinity, -2.5, 0.125, '42', 'x']

export default defineVectors({
  extra: [
    ...['', 'en-US', 'de-DE', 'ja-JP', 'en-IN', 'iw', 'zz', 'en_US', ' fr-CA '].flatMap((locale) =>
      (['decimal', 'percent', 'currency'] as const).flatMap((style) =>
        VALUES.map((value) => ({ inputs: { value }, controls: { style, locale, currency: 'EUR', decimals: 1 } })),
      ),
    ),
    ...['JPY', 'usd', ' GBP ', 'ABC', 'X', '', 'US D', 'BHD'].map((currency) => ({ inputs: { value: -1234.5 }, controls: { style: 'currency', currency } })),
    ...[0, 20, 21, -1, 3.7, 'x', '4'].map((decimals) => ({ inputs: { value: 3.14159 }, controls: { decimals } })),
  ],
})
