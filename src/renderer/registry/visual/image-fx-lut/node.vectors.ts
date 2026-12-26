/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): LUT FX on
 * a story texture. Its table is a texture of pixels (`gfxDataTexture`, logged with their hash); a
 * `.cube` file comes from a URL (the scripted network's fetch) or the asset library (the fake's
 * `getAssetUrl`, answered before the next frame).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const cam = { $texture: 'cam' }
const file = { look: 'file' }

const colours = ['0 0 0', '1 0 0', '0 1 0', '1 1 0', '0 0 1', '1 0 1', '0 1 1', '1 1 1']
/** A size-2 table: identity, but for the given lines in place of the first colours. */
const cube = (head: string, lines = colours, eol = '\n') => [head, ...lines].join(eol) + eol
const plain = cube('LUT_3D_SIZE 2')
/**
 * Everything a `.cube` may hold around the table: comments, a title, a domain, keys in lower case,
 * CRLF line ends, a line of two numbers and one with infinity (both skipped), signs, a leading dot
 * and hex.
 */
const busy = cube(
  '# a grade\r\nTITLE "Warm grade"\r\nlut_3d_size 2\r\nDOMAIN_MIN 0.1 0 0\r\nDOMAIN_MAX 0.9 1 1\r\nLUT_3D_INPUT_RANGE 0 1',
  ['0 0 0', '0.5 0.5', '1e999 0 0', '+1 -0 0', '0 .75 0', '1 1 0', '0 0 0x1', '1 0 1', '0 1 1', '1.5 1 -0.5'],
  '\r\n',
)

export default defineVectors({
  net: [
    // No source, then every built-in look with Mix from the control and the input; an unknown
    // look is the identity; a source that isn't a picture; a look named like an Object key
    // throws (V8's message for destructuring what `look.fn` isn't), which ends a story.
    [
      { inputs: {}, controls: {}, net: [{ texture: ['cam', 640, 360] }] },
      { inputs: { source: cam }, controls: {} },
      { inputs: { source: cam, u_mix: 0.5 }, controls: {} },
      { inputs: { source: cam }, controls: { look: 'warm', u_mix: 0.25 } },
      { inputs: { source: cam }, controls: { look: 'cool' } },
      { inputs: { source: cam }, controls: { look: 'film' } },
      { inputs: { source: cam }, controls: { look: 'mono' } },
      { inputs: { source: cam }, controls: { look: 'sepia' } },
      { inputs: { source: cam }, controls: { look: 'identity' } },
      { inputs: { source: cam }, controls: { look: 'nope' } },
      { inputs: { source: cam }, controls: { look: 'teal-orange' } },
      { inputs: { source: 3 }, controls: {} },
      { inputs: { source: cam }, controls: { look: 'toString' } },
    ],
    [
      { inputs: { source: cam }, controls: { look: 'mono' }, net: [{ texture: ['cam', 64, 64] }] },
      { inputs: { source: cam }, controls: { look: '__proto__' } },
    ],
    // .cube files by URL: none chosen; the URL control (trimmed), then the input over it; a 404, a
    // failed fetch, and each file that isn't one LATCH can use; one asked for then replaced before
    // it arrived (its answer dropped); everything a file may hold around its table; then the edges.
    [
      { inputs: { source: cam }, controls: file, net: [{ texture: ['cam', 320, 240] }] },
      { inputs: { source: cam }, controls: { ...file, url: ' https://luts.test/a.cube ' } },
      { inputs: { source: cam }, controls: { ...file, url: ' https://luts.test/a.cube ' }, net: [{ respond: 0, status: 200, body: plain }] },
      { inputs: { source: cam, url: 'https://luts.test/b.cube' }, controls: { ...file, url: 'https://luts.test/a.cube' } },
      { inputs: { source: cam, url: 'https://luts.test/b.cube' }, controls: file, net: [{ respond: 1, status: 404, body: '' }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/c.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/c.cube' }, net: [{ fail: 2, error: 'Failed to fetch' }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/d.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/d.cube' }, net: [{ respond: 3, status: 200, body: 'LUT_1D_SIZE 4\nLUT_3D_SIZE 2\n' }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/e.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/e.cube' }, net: [{ respond: 4, status: 200, body: '0 0 0\n' }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/f.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/f.cube' }, net: [{ respond: 5, status: 200, body: 'LUT_3D_SIZE 66\n' }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/g.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/g.cube' }, net: [{ respond: 6, status: 200, body: cube('LUT_3D_SIZE 2', colours.slice(1)) }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/h.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/i.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/i.cube' }, net: [{ respond: 7, status: 200, body: plain }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/i.cube' }, net: [{ respond: 8, status: 200, body: busy }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/i.cube', u_mix: 0.75 } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/j.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/j.cube' }, net: [{ respond: 9, status: 200, body: cube('LUT_3D_SIZE 2\nDOMAIN_MIN 0 0\nDOMAIN_MAX x 1 1') }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/k.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/k.cube' }, net: [{ respond: 10, status: 200, body: 'LUT_3D_SIZE 2.5\n' }] },
      // A `data:` URL is fetched, not looked up; a 300 isn't ok; 65 is the largest size there is.
      { inputs: { source: cam }, controls: { ...file, url: 'data:text/plain,LUT_3D_SIZE%202' } },
      { inputs: { source: cam }, controls: { ...file, url: 'data:text/plain,LUT_3D_SIZE%202' }, net: [{ respond: 11, status: 200, body: plain }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/m.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/m.cube' }, net: [{ respond: 12, status: 300, body: plain }] },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/n.cube' } },
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/n.cube' }, net: [{ respond: 13, status: 200, body: 'LUT_3D_SIZE 65\n' }] },
      // Lines of four numbers keep three (a domain's too); a level that rounds a byte apart as a
      // double and as the float the table holds (just under 1.5 of 255, and just over).
      { inputs: { source: cam }, controls: { ...file, url: 'https://luts.test/o.cube' } },
      {
        inputs: { source: cam },
        controls: { ...file, url: 'https://luts.test/o.cube' },
        net: [{ respond: 14, status: 200, body: cube('LUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0 0.5', ['0.005882352841176471 0 0 1', ...colours.slice(1)]) }],
      },
    ],
    // .cube files from the library: one the library has (asked, answered before the next frame,
    // then fetched); one it hasn't; a sample it reads from the site; a URL wins over the file; a
    // look of its own clears the file's.
    [
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' }, net: [{ texture: ['cam', 640, 480] }, { asset: ['asset_1', 'blob:latch/1'] }] },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' } },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' }, net: [{ respond: 0, status: 200, body: plain }] },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_2' } },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_2' } },
      { inputs: { source: cam }, controls: { ...file, file: 'sample:robot' } },
      { inputs: { source: cam }, controls: { ...file, file: 'sample:robot' } },
      { inputs: { source: cam }, controls: { ...file, file: 'sample:robot', url: 'https://luts.test/a.cube' } },
      { inputs: { source: cam }, controls: { ...file, file: 7 } },
      { inputs: { source: cam }, controls: { look: 'sepia', file: 'asset_1' } },
    ],
    // Stop while the library is asked, and again while the file downloads: the answer and the
    // file still come (their fetch is made), but the node starts over and drops them; Stop with a
    // table frees its texture.
    [
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' }, net: [{ texture: ['cam', 640, 480] }, { asset: ['asset_1', 'blob:latch/1'] }] },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' }, stop: true },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' }, stop: true },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' }, net: [{ respond: 0, status: 200, body: plain }] },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' } },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' }, net: [{ respond: 1, status: 200, body: plain }] },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' }, net: [{ respond: 2, status: 200, body: plain }] },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' }, stop: true },
      { inputs: {}, controls: { ...file, file: 'asset_1' } },
      { inputs: {}, controls: { ...file, file: 'asset_1' }, net: [{ respond: 3, status: 200, body: plain }] },
      { inputs: { source: cam }, controls: { ...file, file: 'asset_1' } },
    ],
  ],
})
