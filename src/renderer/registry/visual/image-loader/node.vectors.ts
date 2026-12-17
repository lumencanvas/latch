/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): pictures
 * loaded from a URL or the asset library, on the recorders' scripted pictures
 * (tests/helpers/fakeImage.ts). Each `img.src` is logged (`imgSrc`, numbered in the story) and the
 * story says when it loads (`imageLoad`, with its size) or fails (`imageFail`); a loaded picture
 * becomes a texture named for the node (`gfxImage`), and each one replaced or let go is disposed
 * (`gfxDispose`). The library is the fake's `getAssetUrl`, answered before the next frame.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import type { Step } from '../../../../../tests/helpers/vectorScenarios'

type F = Omit<Step, 'inputs' | 'controls'> & { controls?: Record<string, unknown>; url?: unknown; trigger?: unknown }
/** Controls carry on from frame to frame; the inputs are each frame's own (none: undefined). */
const story = (list: F[]): Step[] => {
  let controls: Record<string, unknown> = {}
  return list.map(({ url, trigger, ...f }) => {
    controls = { ...controls, ...f.controls }
    const inputs: Record<string, unknown> = {}
    if (url !== undefined) inputs.url = url
    if (trigger !== undefined) inputs.trigger = trigger
    return { ...f, inputs, controls }
  })
}

const A = 'https://pics.test/a.png'
const B = 'https://pics.test/b.jpg'
const C = 'https://pics.test/c.webp'

export default defineVectors({
  net: [
    // From a URL: none; the control's, loading until it arrives, then its texture and size, and
    // not loaded again; a new URL loads while the old texture stays up, and replaces it (freed)
    // once it arrives. A wired URL wins over the control. A URL changed while one loads waits for
    // it, then loads. A failure says why, drops the texture (freed) and the size; an empty URL
    // outputs nothing and no error; the next load clears the error.
    story([
      { controls: { url: '', assetId: null, crossOrigin: 'anonymous' } },
      { controls: { url: A } },
      { },
      { net: [{ imageLoad: 1, size: [640, 360] }] },
      { },
      { controls: { url: B } },
      { net: [{ imageLoad: 2, size: [32, 48] }] },
      { url: C },
      { url: A },
      { url: A, net: [{ imageLoad: 3, size: [100, 100] }] },
      { url: A },
      { url: A, net: [{ imageFail: 4 }] },
      { url: A },
      { url: '' },
      { url: B },
      { url: B, net: [{ imageLoad: 5, size: [7, 9] }] },
    ]),
    // Cross Origin: as Chrome reflects the attribute (`use-credentials` in any case; anything else,
    // even empty, anonymous), `none` sets none, and unset is anonymous. A number for a URL is its
    // string; 0 is no URL (falsy, though not nullish, so the control isn't read), and what loads
    // meanwhile isn't output; null is unwired (the control). A load that settled says nothing more.
    // A URL whose string is empty (an empty array) starts no load Chrome fetches: its `error` fires
    // before the next frame by itself, dropping the texture; the next frame's array isn't the one
    // loaded, so it's loaded again.
    story([
      { controls: { url: A, crossOrigin: 'none' } },
      { controls: { url: B, crossOrigin: 'USE-Credentials' }, net: [{ imageFail: 1 }] },
      { controls: { url: C, crossOrigin: '' }, net: [{ imageFail: 2 }] },
      { controls: { url: A, crossOrigin: 'cors?' }, net: [{ imageFail: 3 }] },
      { controls: { url: B, crossOrigin: null }, net: [{ imageFail: 4 }] },
      { controls: { url: C, crossOrigin: undefined }, net: [{ imageFail: 5 }] },
      { url: 5, net: [{ imageFail: 6 }] },
      { url: 0, net: [{ imageLoad: 7, size: [1, 1] }] },
      { url: null },
      { url: null, net: [{ imageLoad: 7, size: [2, 2] }, { imageLoad: 8, size: [3, 3] }] },
      { url: null },
      { url: [] },
      { url: [] },
      { url: A },
      { url: A, net: [{ imageLoad: 9, size: [6, 6] }] },
    ]),
    // Reload: a rising edge (true or a positive number; a string isn't high) loads the same URL
    // again, once per press; a press while it loads is lost. Stop while a picture loads: it arrives to nothing (no texture), and Play loads anew.
    // Stop with a texture frees it, and Play loads again.
    story([
      { controls: { url: A, crossOrigin: 'anonymous' } },
      { net: [{ imageLoad: 1, size: [64, 64] }] },
      { trigger: 1 },
      { trigger: 1 },
      { trigger: 0, net: [{ imageLoad: 2, size: [64, 32] }] },
      { trigger: 'go' },
      { trigger: 0 },
      { trigger: true },
      { trigger: 0 },
      { trigger: 2 },
      { trigger: 0, stop: true },
      { net: [{ imageLoad: 3, size: [8, 8] }] },
      { net: [{ imageLoad: 4, size: [16, 16] }] },
      { stop: true },
      { net: [{ imageLoad: 5, size: [20, 10] }] },
    ]),
    // From the library: the asset wins over the URL; asked once, its answer loads with Cross
    // Origin anonymous whatever the control says; once loaded it holds without an error output.
    // Reload asks again. Another asset loads in place of the first (freed). A missing asset says
    // so once, not asked again until Reload; so does one the library answers with an empty URL. An
    // asset whose picture fails keeps the old texture.
    // No asset: back to the URL, which loads.
    story([
      { url: A, controls: { assetId: 'asset_1', crossOrigin: 'none' }, net: [{ asset: ['asset_1', 'blob:latch/1'] }, { asset: ['asset_2', 'blob:latch/2'] }, { asset: ['blank', ''] }] },
      { url: A },
      { url: A, net: [{ imageLoad: 1, size: [300, 200] }] },
      { url: A },
      { url: A, trigger: 1 },
      { url: A },
      { url: A, net: [{ imageLoad: 2, size: [300, 201] }] },
      { url: A, controls: { assetId: 'asset_2' } },
      { url: A },
      { url: A, net: [{ imageLoad: 3, size: [50, 50] }] },
      { url: A, controls: { assetId: 'missing' } },
      { url: A },
      { url: A },
      { url: A, trigger: 1 },
      { url: A },
      { url: A, controls: { assetId: 'blank' } },
      { url: A },
      { url: A, controls: { assetId: 'asset_1' } },
      { url: A },
      { url: A, net: [{ imageFail: 4 }] },
      { url: A },
      { url: A, controls: { assetId: '' } },
      { url: A, net: [{ imageLoad: 5, size: [2, 3] }] },
    ]),
    // Stop while the library looks: its answer arrives to nothing (no picture asked for), and the
    // run after Stop asks again and loads only its own. An asset changed while one loads waits for
    // it, then loads.
    story([
      { controls: { assetId: 'asset_1' }, net: [{ asset: ['asset_1', 'data:image/png;base64,AAAA'] }, { asset: ['asset_2', 'blob:latch/2'] }] },
      { stop: true },
      { },
      { controls: { assetId: 'asset_2' } },
      { net: [{ imageLoad: 1, size: [4, 4] }] },
      { },
      { net: [{ imageLoad: 2, size: [5, 5] }] },
      { },
    ]),
  ],
})
