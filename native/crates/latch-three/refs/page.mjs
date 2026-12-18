// Renders scenes.mjs with r187's WebGPURenderer and WebGLRenderer and posts each as RGBA rows,
// top first (server.mjs writes them as PNGs).
import * as GPU from 'three';
import * as GL from 'three/webgl';
import { SCENES, W, H } from './scenes.mjs';
const log = (s) => { document.getElementById('log').textContent += '\n' + s; console.log('[ref] ' + s); };
const save = (name, px) => fetch(`/save?name=${name}&w=${W}&h=${H}`, { method: 'POST', body: px });

async function webgpu(name) {
  // A canvas whose texture this page owns, so it can be copied out (as three.c's tools do).
  let cfg = null, texture = null;
  const ctx = { configure(c) { cfg = c; texture = null; }, unconfigure() { cfg = null; }, getConfiguration() { return cfg; },
    getCurrentTexture() {
      if (!texture) texture = cfg.device.createTexture({ size: [W, H], format: cfg.format, usage: cfg.usage | GPUTextureUsage.COPY_SRC });
      return texture;
    } };
  const canvas = { width: W, height: H, style: {}, getContext: (t) => (t === 'webgpu' ? ctx : null), addEventListener() {}, removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }) };
  ctx.canvas = canvas;
  const renderer = new GPU.WebGPURenderer({ canvas, antialias: false });
  await renderer.init();
  if (!renderer.backend.isWebGPUBackend) throw new Error('no WebGPU');
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  const { scene, camera } = SCENES[name](GPU, renderer);
  renderer.render(scene, camera);
  const device = renderer.backend.device, tex = ctx.getCurrentTexture();
  const buf = device.createBuffer({ size: W * 4 * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: W * 4 }, { width: W, height: H });
  device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const m = new Uint8Array(buf.getMappedRange()), bgra = tex.format.startsWith('bgra'), px = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    px[i * 4] = m[i * 4 + (bgra ? 2 : 0)]; px[i * 4 + 1] = m[i * 4 + 1]; px[i * 4 + 2] = m[i * 4 + (bgra ? 0 : 2)]; px[i * 4 + 3] = 255;
  }
  await save(name + '.webgpu', px);
  renderer.dispose();
  log(name + ': webgpu');
}

async function webgl(name) {
  const renderer = new GL.WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  const { scene, camera } = SCENES[name](GL, renderer);
  renderer.render(scene, camera);
  const gl = renderer.getContext(), raw = new Uint8Array(W * H * 4), px = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  for (let y = 0; y < H; y++) px.set(raw.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
  for (let i = 0; i < W * H; i++) px[i * 4 + 3] = 255;
  await save(name + '.webgl', px);
  renderer.dispose();
  log(name + ': webgl');
}

(async () => {
  try {
    for (const name of Object.keys(SCENES)) { await webgpu(name); await webgl(name); }
    log('done');
  } catch (e) { log('error ' + (e.stack || e)); }
})();
