/**
 * Third-party licence notices for the renderer build (node parity plan, E14).
 *
 * rollup-plugin-license reads each bundled package's licence and NOTICE files. Vite builds every
 * worker (`ai.worker.ts`, `opencv.worker.ts`, `webllm.worker.ts`) as its own Rollup build, so one
 * collector instance runs in the main build and in each worker build, all feeding one shared map;
 * the main build's `closeBundle` (after every worker bundle) writes the merged file to
 * `<outDir>/THIRD_PARTY_LICENSES.txt`. Code that ships outside npm (the vendored OpenCV.js, the
 * extra notices bellows-voice carries) is appended from files in the repo.
 *
 * The build fails if a bundled package's only licence is copyleft or non-commercial (§9 risks:
 * no AGPL like Strudel, no Prosperity like lygia), because LATCH ships under MIT.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import license from 'rollup-plugin-license'
import type { Dependency } from 'rollup-plugin-license'
import type { Plugin, ResolvedConfig } from 'vite'

export const LICENSES_FILE = 'THIRD_PARTY_LICENSES.txt'

/** Software that ships with LATCH without going through the bundler. */
export interface ExtraNotice {
  name: string
  version: string
  license: string
  homepage: string
  /** Path to the licence or notice text, relative to the project root. */
  file: string
}

export const EXTRA_NOTICES: readonly ExtraNotice[] = [
  {
    name: 'OpenCV.js',
    version: '4.9.0',
    license: 'Apache-2.0',
    homepage: 'https://github.com/opencv/opencv',
    file: 'scripts/licenses/Apache-2.0.txt', // OpenCV 4.5+ is Apache-2.0 with the standard text
  },
  {
    // three's package has it, and no licence file for it.
    name: "Draco (glTF's decoder, from three.js)",
    version: '',
    license: 'Apache-2.0',
    homepage: 'https://github.com/google/draco',
    file: 'scripts/licenses/Apache-2.0.txt',
  },
  {
    name: 'bellows-voice (notices for CHIMERA and the CMU Pronouncing Dictionary)',
    version: '',
    license: 'MIT, BSD-2-Clause',
    homepage: 'https://www.npmjs.com/package/bellows-voice',
    file: 'public/THIRD_PARTY_NOTICES.md',
  },
  {
    // The desktop app comes with it and a browser fetches it on first use (the maintainer chose the
    // standard GPL build). Listed for both, so the app says what it runs and under which licence.
    name: 'FFmpeg (ffmpeg.wasm core)',
    version: '0.12.10',
    license: 'GPL-2.0-or-later',
    homepage: 'https://github.com/ffmpegwasm/ffmpeg.wasm',
    file: 'scripts/licenses/ffmpeg-core-notice.txt',
  },
  {
    name: 'EmulatorJS and its emulator cores', // as FFmpeg's
    version: '4.2.3',
    license: 'GPL-3.0; each core under its own',
    homepage: 'https://github.com/EmulatorJS/EmulatorJS',
    file: 'scripts/licenses/emulatorjs-notice.txt',
  },
]

/**
 * Standard texts for packages that declare a licence in package.json but ship no LICENSE file
 * (MediaPipe tasks, onnxruntime-web/common, @clasp-to/core). `{{copyright}}` in the MIT text is
 * filled from COPYRIGHT_HOLDERS, else the package's author.
 */
export const STANDARD_TEXT_FILES: Readonly<Record<string, string>> = {
  'Apache-2.0': 'scripts/licenses/Apache-2.0.txt',
  MIT: 'scripts/licenses/MIT.txt',
}

/** Where a package's author field isn't its copyright holder (ONNX Runtime's repo LICENSE). */
export const COPYRIGHT_HOLDERS: Readonly<Record<string, string>> = {
  'onnxruntime-web': 'Microsoft Corporation',
  'onnxruntime-common': 'Microsoft Corporation',
}

/** Licence terms LATCH can't ship inside its MIT bundle. */
const DENIED = /\b(A?GPL|LGPL|SSPL|BUSL|Prosperity|Commons-Clause|CC-BY-NC|CC-BY-NC-SA|EUPL|MPL)\b/i

/**
 * True when at least one alternative of an SPDX expression is free of denied terms, so
 * `(MIT OR GPL-3.0)` passes and `GPL-3.0` or `MIT AND AGPL-3.0` fail. A package with no licence
 * field is reported by the plugin's own unlicensed warning rather than failing here.
 */
export function isLicenseAllowed(spdx: string | null): boolean {
  if (!spdx) return true
  const alternatives = spdx.replace(/[()]/g, ' ').split(/\s+OR\s+/i)
  return alternatives.some((alt) => !DENIED.test(alt))
}

const RULE = '-'.repeat(80)

function sourceOf(dep: Dependency): string {
  const repo = typeof dep.repository === 'string' ? dep.repository : dep.repository?.url
  return (repo || dep.homepage || '').replace(/^git\+/, '').replace(/\.git$/, '')
}

function licenceTextOf(dep: Dependency, standardTexts: Readonly<Record<string, string>>): string {
  const own = dep.licenseText?.trim()
  if (own) return own
  const standard = dep.license ? standardTexts[dep.license] : undefined
  if (!standard) return `Licence: ${dep.license ?? 'unknown'} (no licence file in the package).`
  const holder = (dep.name && COPYRIGHT_HOLDERS[dep.name]) || dep.author?.name || `the ${dep.name} authors`
  return `(The package ships no licence file; this is the standard ${dep.license} text.)\n\n` +
    standard.replace('{{copyright}}', holder).trim()
}

/** One deduplicated, name-sorted text file with every licence and NOTICE text. */
export function formatThirdPartyLicenses(
  deps: readonly Dependency[],
  extras: readonly { notice: ExtraNotice; text: string }[] = [],
  standardTexts: Readonly<Record<string, string>> = {},
): string {
  const unique = new Map<string, Dependency>()
  for (const dep of deps) {
    if (!dep.name) continue
    unique.set(`${dep.name}@${dep.version ?? ''}`, dep)
  }
  const sorted = Array.from(unique.values()).sort((a, b) =>
    (a.name ?? '').localeCompare(b.name ?? '') || (a.version ?? '').localeCompare(b.version ?? ''),
  )

  const blocks = sorted.map((dep) => {
    const lines = [RULE, `${dep.name}@${dep.version ?? ''} (${dep.license ?? 'no licence field'})`]
    const source = sourceOf(dep)
    if (source) lines.push(source)
    lines.push('', licenceTextOf(dep, standardTexts))
    if (dep.noticeText?.trim()) lines.push('', 'NOTICE:', '', dep.noticeText.trim())
    return lines.join('\n')
  })
  for (const { notice, text } of extras) {
    const title = notice.version ? `${notice.name}@${notice.version}` : notice.name
    blocks.push([RULE, `${title} (${notice.license})`, notice.homepage, '', text.trim()].join('\n'))
  }

  return [
    'LATCH: third-party software notices',
    '',
    `LATCH is MIT-licensed. It includes the ${sorted.length} npm packages and ${extras.length} other components`,
    'below, each under its own licence, reproduced here with any NOTICE file as those licences require.',
    '',
    ...blocks,
    RULE,
    '',
  ].join('\n')
}

/**
 * Vite plugins for the renderer config: `plugins` for the main build (collector + writer) and
 * `workerPlugins` for `worker.plugins` (collector only). Build-only.
 */
export function thirdPartyLicenses(root: string): { plugins: Plugin[]; workerPlugins: () => Plugin[] } {
  const collected: Dependency[] = []
  let outDir = ''

  const collector = (): Plugin => ({
    ...(license({
      thirdParty: {
        includePrivate: false,
        allow: { test: (dep) => isLicenseAllowed(dep.license), failOnViolation: true, failOnUnlicensed: false },
        output: (deps) => { collected.push(...deps) },
      },
    }) as unknown as Plugin),
    apply: 'build',
  })

  const writer: Plugin = {
    name: 'latch-third-party-licenses',
    apply: 'build',
    configResolved(config: ResolvedConfig) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const extras = EXTRA_NOTICES.map((notice) => ({
        notice,
        text: readFileSync(resolve(root, notice.file), 'utf8'),
      }))
      const standardTexts = Object.fromEntries(
        Object.entries(STANDARD_TEXT_FILES).map(([id, file]) => [id, readFileSync(resolve(root, file), 'utf8')]),
      )
      writeFileSync(resolve(outDir, LICENSES_FILE), formatThirdPartyLicenses(collected, extras, standardTexts))
    },
  }

  return { plugins: [collector(), writer], workerPlugins: () => [collector()] }
}
