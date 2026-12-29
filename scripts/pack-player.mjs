/**
 * The native player as Export App in a browser fetches it: a zip for each system's program and each of its
 * libraries, and `player-parts.json`, which lists them.
 *
 *   node scripts/pack-player.mjs <out> <system>=<player folder>...
 *
 * A player folder is what native/stage-player.sh makes, a Mac's signed by native/sign-player.sh. `src/renderer/services/exportApp/parts.ts` reads these.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'
import { zipSync } from 'fflate'

const root = join(import.meta.dirname, '..')
const [out, ...players] = process.argv.slice(2)
if (!out || !players.length) throw new Error('node scripts/pack-player.mjs <out> <system>=<player folder>...')
mkdirSync(out, { recursive: true })

/** Every file in a folder. A link is what it leads to. */
const inside = (from) => readdirSync(from, { recursive: true }).map((p) => join(from, p)).filter((p) => statSync(p).isFile())

/** The files at `paths` as one of `system`'s parts, by their places in `player`. */
function pack(system, name, player, paths) {
  const place = (path) => relative(player, path).split(sep).join('/')
  const files = Object.fromEntries(paths.sort().map((path) => [place(path), new Uint8Array(readFileSync(path))]))
  // The same files make the same zip.
  const zip = zipSync(files, { level: 9, mtime: new Date('2000-01-01T00:00:00') })
  // Not `.zip`: Macs update from the first zip of a release with their system in its name.
  const file = `player-${system}-${name}.part`
  writeFileSync(join(out, file), zip)
  console.log(`${file}: ${(zip.length / 1e6).toFixed(1)} MB`)
  const run = paths.filter((path) => statSync(path).mode & 0o111).map(place)
  return { file, bytes: zip.length, sha256: createHash('sha256').update(zip).digest('hex'), run }
}

const systems = {}
const notarized = []
for (const given of players) {
  const [system, player] = given.split('=')
  // A Mac's is an app, its libraries in folders its signature lets be missing.
  const app = join(player, 'LATCH Player.app')
  if (existsSync(app)) {
    const runtime = join(app, 'Contents/Resources/runtime')
    const parts = { latch: pack(system, 'latch', app, inside(app).filter((path) => !path.startsWith(runtime + sep))) }
    for (const folder of readdirSync(runtime)) {
      const library = basename(folder, '.lproj')
      parts[library] = pack(system, library, app, inside(join(runtime, folder)))
    }
    systems[system] = parts
    // Apple's ticket, stapled to it.
    if (existsSync(join(app, 'Contents/CodeResources'))) notarized.push(system)
    continue
  }
  const program = readdirSync(player).find((f) => /^latch(\.exe)?$/.test(f))
  if (!program) throw new Error(`${player}: no latch in it`)
  const parts = { latch: pack(system, 'latch', player, [join(player, program)]) }
  for (const library of readdirSync(join(player, 'runtime'))) parts[library] = pack(system, library, player, inside(join(player, 'runtime', library)))
  systems[system] = parts
}
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const nodes = JSON.parse(readFileSync(join(root, 'native/ported.json'), 'utf8'))
writeFileSync(join(out, 'player-parts.json'), JSON.stringify({ version, nodes, notarized, systems }))
