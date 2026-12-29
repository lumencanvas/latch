/**
 * bellows' files as assets of the app. bellowsjs (the TypeScript nodes) and the Rust core's host
 * load the worklets from the same URLs: a worklet module runs once per URL, and its processors can
 * be registered only once, so the two engines share them in one page.
 */

export const kernelWorkletUrl = async (): Promise<string> => (await import('bellowsjs/worklet.js?url')).default
export const voiceWorkletUrl = async (): Promise<string> => (await import('bellows-voice/worklet.js?url')).default
/** Its DSP. The tests give the module itself, compiled. */
export const kernelWasmUrl = async (): Promise<string | WebAssembly.Module> => (await import('bellowsjs/bellows.wasm?url')).default
