/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). The PMREM
 * is the host's (tests/helpers/fakeThree.ts logs `threeEnv` and `threeEnvFree`), and so is an HDRI's
 * load (`hdrLoad`, answered by the story's `hdrLoaded` / `hdrFailed`, and `hdrFree`).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const scene = { $grid3d: 'scene3d' }
const sky = { source: 'sky' }
const hdri = (url: string) => ({ source: 'hdri', hdriUrl: url })

export default defineVectors({
  sequences: [
    // The sun rising through the horizon 30 ms a frame: its key changes every frame, the sky is
    // rebuilt at most every 100 ms, and the sun light comes on above -2° (warmer and weaker low).
    Array.from({ length: 26 }, (_, i) => ({ inputs: { scene, sunElevation: -6 + i * 0.7 }, controls: sky, perfNow: 1000 + i * 30 })),
    // Each source in turn, the background off and on, its blur and brightness, the sky's other
    // controls; an HDRI with no file leaves no light, and the scene's own background returns.
    [
      { inputs: { scene }, controls: {}, perfNow: 0 },
      { inputs: { scene }, controls: { ...sky, sunAzimuth: 90, haze: 6.03, clouds: 0.333 }, perfNow: 16 },
      { inputs: { scene }, controls: { ...sky, background: false, onlyLight: false, sunLight: false }, perfNow: 200 },
      { inputs: { scene }, controls: { ...sky, blur: 0.4, backgroundIntensity: 2.5, intensity: 3 }, perfNow: 400 },
      { inputs: { scene }, controls: hdri(''), perfNow: 600 },
      { inputs: { scene }, controls: { source: 'room', background: false }, perfNow: 700 },
      { inputs: { scene }, controls: { source: 'room' }, perfNow: 800 },
      { inputs: { scene, intensity: 2, sunElevation: 45, sunAzimuth: -400 }, controls: { ...sky, sunIntensity: 5 }, perfNow: 900 },
      { inputs: { scene, intensity: null, sunElevation: '12' }, controls: { ...sky, sunElevation: 80, sunIntensity: 50, haze: -1 }, perfNow: 1000 },
    ],
    // Another scene: the light taken off the first. Then something that isn't a scene lets go of
    // it all, and the first scene gets a fresh light.
    [
      { inputs: { scene }, controls: sky, perfNow: 0 },
      { inputs: { scene: { $grid3d: 'scene3d:2' } }, controls: sky, perfNow: 50 },
      { inputs: { scene: { $grid3d: 'object3d' } }, controls: sky, perfNow: 100 },
      { inputs: { scene }, controls: sky, perfNow: 150 },
      { inputs: {}, controls: { source: 'room' }, perfNow: 200 },
      { inputs: { scene }, controls: { source: 'room' }, perfNow: 250 },
    ],
  ],
  net: [
    // An HDRI by URL (the control's, trimmed), loading, then landed (a PMREM a quarter its width,
    // a power of two); another from the input over it (the first's texture let go of), which
    // fails; the first again (loaded anew); a third asked for before the second arrives, which
    // is let go of as it lands; no file; the third again, built from what landed; no scene.
    [
      { inputs: { scene }, controls: hdri('  https://hdri.test/a.hdr '), perfNow: 0 },
      { inputs: { scene }, controls: hdri('  https://hdri.test/a.hdr '), perfNow: 16 },
      { inputs: { scene }, controls: hdri('  https://hdri.test/a.hdr '), perfNow: 32, net: [{ hdrLoaded: [0, 2048, 1024] }] },
      { inputs: { scene, hdri: 'https://hdri.test/b.hdr' }, controls: hdri('https://hdri.test/a.hdr'), perfNow: 48 },
      { inputs: { scene, hdri: 'https://hdri.test/b.hdr' }, controls: hdri('https://hdri.test/a.hdr'), perfNow: 64, net: [{ hdrFailed: [1, 'fetch for "https://hdri.test/b.hdr" responded with 404: Not Found'] }] },
      { inputs: { scene, hdri: 'https://hdri.test/b.hdr' }, controls: hdri(''), perfNow: 80 },
      { inputs: { scene }, controls: hdri('https://hdri.test/a.hdr'), perfNow: 96 },
      { inputs: { scene, hdri: 'https://hdri.test/c.hdr' }, controls: hdri('https://hdri.test/a.hdr'), perfNow: 112 },
      { inputs: { scene, hdri: 'https://hdri.test/c.hdr' }, controls: hdri(''), perfNow: 128, net: [{ hdrLoaded: [2, 64, 32] }] },
      { inputs: { scene, hdri: 'https://hdri.test/c.hdr' }, controls: hdri(''), perfNow: 144, net: [{ hdrLoaded: [3, 100, 50] }] },
      { inputs: { scene, hdri: '' }, controls: hdri(' '), perfNow: 160 },
      { inputs: { scene, hdri: 'https://hdri.test/c.hdr' }, controls: { ...hdri(''), background: false }, perfNow: 176 },
      { inputs: {}, controls: hdri(''), perfNow: 192 },
    ],
    // A load let go of with its node lands after: its texture disposed as it lands. Then the
    // node starts afresh.
    [
      { inputs: { scene }, controls: hdri('https://hdri.test/d.hdr'), perfNow: 0 },
      { inputs: {}, controls: hdri('https://hdri.test/d.hdr'), perfNow: 16 },
      { inputs: {}, controls: hdri('https://hdri.test/d.hdr'), perfNow: 32, net: [{ hdrLoaded: [0, 512, 256] }] },
      { inputs: { scene }, controls: hdri('https://hdri.test/d.hdr'), perfNow: 48 },
    ],
    // One landing the frame its node lets go: the light it never made, its texture with the node.
    [
      { inputs: { scene }, controls: hdri('https://hdri.test/e.hdr'), perfNow: 0 },
      { inputs: {}, controls: hdri('https://hdri.test/e.hdr'), perfNow: 16, net: [{ hdrLoaded: [0, 4096, 2048] }] },
    ],
  ],
})
