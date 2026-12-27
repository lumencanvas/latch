import { expect, it } from 'vitest'
import { formatBytes } from '@/utils/formatBytes'

it('reads as a size does, and never as 1000 of the smaller unit', () => {
  expect([0, 1, 1499, 999_499, 999_500, 1.44e6, 9.96e6, 999.4e6, 999.6e6, 2.34e9].map(formatBytes))
    .toEqual(['0 KB', '1 KB', '1 KB', '999 KB', '1 MB', '1.4 MB', '10 MB', '999 MB', '1 GB', '2.3 GB'])
})
