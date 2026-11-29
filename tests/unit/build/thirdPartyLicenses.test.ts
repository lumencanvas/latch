import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Dependency } from 'rollup-plugin-license'
import {
  EXTRA_NOTICES,
  STANDARD_TEXT_FILES,
  formatThirdPartyLicenses,
  isLicenseAllowed,
} from '../../../scripts/thirdPartyLicenses'

const ROOT = resolve(__dirname, '../../..')

function dep(over: Partial<Dependency>): Dependency {
  return {
    name: 'pkg', version: '1.0.0', license: 'MIT', licenseText: 'MIT text', noticeText: null,
    maintainers: [], description: null, repository: null, homepage: null, private: false,
    author: null, contributors: [], text: () => '',
    ...over,
  }
}

describe('isLicenseAllowed', () => {
  it('allows permissive licences', () => {
    for (const id of ['MIT', 'ISC', '0BSD', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '(MIT OR Apache-2.0)']) {
      expect(isLicenseAllowed(id), id).toBe(true)
    }
  })

  it('denies copyleft and non-commercial licences LATCH cannot ship under MIT', () => {
    for (const id of ['GPL-3.0', 'AGPL-3.0-or-later', 'LGPL-2.1', 'MPL-2.0', 'SEE LICENSE IN Prosperity', 'MIT AND AGPL-3.0']) {
      expect(isLicenseAllowed(id), id).toBe(false)
    }
  })

  it('allows a dual licence when one alternative is permissive', () => {
    expect(isLicenseAllowed('(MIT OR GPL-3.0-or-later)')).toBe(true)
    expect(isLicenseAllowed('GPL-2.0 OR AGPL-3.0')).toBe(false)
  })

  it('leaves packages without a licence field to the plugin warning', () => {
    expect(isLicenseAllowed(null)).toBe(true)
  })
})

describe('formatThirdPartyLicenses', () => {
  it('dedupes by name and version and sorts by name', () => {
    const out = formatThirdPartyLicenses([
      dep({ name: 'zeta' }), dep({ name: 'alpha' }), dep({ name: 'zeta' }), dep({ name: null }),
    ])
    expect(out.match(/^zeta@1\.0\.0/gm)).toHaveLength(1)
    expect(out.indexOf('alpha@1.0.0')).toBeLessThan(out.indexOf('zeta@1.0.0'))
    expect(out).toContain('It includes the 2 npm packages')
  })

  it('reproduces NOTICE files, as Apache-2.0 requires', () => {
    const out = formatThirdPartyLicenses([dep({ license: 'Apache-2.0', noticeText: 'Copyright Acme' })])
    expect(out).toContain('NOTICE:\n\nCopyright Acme')
  })

  it('fills in the standard text, with the copyright holder, when a package ships none', () => {
    const out = formatThirdPartyLicenses(
      [
        dep({ name: 'onnxruntime-web', licenseText: null, author: { name: 'fs-eire', email: null, url: null, text: () => '' } }),
        dep({ name: 'other', licenseText: null, author: { name: 'Jo', email: null, url: null, text: () => '' } }),
        dep({ name: 'odd', license: 'WTFPL', licenseText: null }),
      ],
      [],
      { MIT: 'Copyright (c) {{copyright}}' },
    )
    expect(out).toContain('Copyright (c) Microsoft Corporation')
    expect(out).toContain('Copyright (c) Jo')
    expect(out).toContain('standard MIT text')
    expect(out).toContain('Licence: WTFPL (no licence file in the package).')
  })

  it('appends software that ships outside npm', () => {
    const out = formatThirdPartyLicenses([dep({})], [{ notice: EXTRA_NOTICES[0], text: 'Apache text' }])
    expect(out).toContain('OpenCV.js@4.9.0 (Apache-2.0)')
    expect(out).toContain('and 1 other components')
  })
})

describe('licence source files', () => {
  it('every extra notice and standard text file exists, so the build can read it', () => {
    for (const file of [...EXTRA_NOTICES.map((n) => n.file), ...Object.values(STANDARD_TEXT_FILES)]) {
      expect(existsSync(resolve(ROOT, file)), file).toBe(true)
    }
  })

  it('the MIT template has a copyright slot and the Apache text is complete', () => {
    expect(readFileSync(resolve(ROOT, STANDARD_TEXT_FILES.MIT), 'utf8')).toContain('Copyright (c) {{copyright}}')
    expect(readFileSync(resolve(ROOT, STANDARD_TEXT_FILES['Apache-2.0']), 'utf8')).toContain('END OF TERMS AND CONDITIONS')
  })
})
