import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'format-number',
  name: 'Format Number',
  version: '1.0.0',
  category: 'data',
  description: 'Format number with locale and options',
  icon: 'coins',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'value', type: 'number', label: 'Value' }],
  outputs: [{ id: 'result', type: 'string', label: 'Result' }],
  controls: [
    {
      id: 'style',
      type: 'select',
      label: 'Style',
      default: 'decimal',
      props: { options: ['decimal', 'percent', 'currency'] },
    },
    { id: 'currency', type: 'text', label: 'Currency', default: 'USD', when: { style: 'currency' } },
    { id: 'decimals', type: 'number', label: 'Decimals', default: 2, props: { min: 0, max: 20, step: 1 } },
    { id: 'locale', type: 'text', label: 'Locale', default: '', props: { placeholder: 'en-US (blank = system)' } },
  ],
  tags: ['format', 'number', 'currency', 'percent', 'locale'],
  info: {
    overview: 'Formats a number as a locale-aware string with support for decimal, percent, and currency styles. You can control the number of decimal places and the currency code. The output is a display-ready string.',
    tips: [
      'Set the style to "currency" and specify a currency code like "EUR" or "JPY" for localized money formatting.',
      'Use the decimals control to round values for cleaner display output.',
      'Percent style expects a 0-1 fraction (0.25 → 25%).',
      'Leave Locale blank to use the system locale, or enter a tag like "de-DE" or "ja-JP".',
    ],
    pairsWith: ['to-number', 'parse-float', 'expression', 'to-string'],
  },
}

export default defineNode({ definition })
