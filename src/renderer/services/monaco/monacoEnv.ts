/**
 * Monaco worker environment — configured ONCE, before any `monaco.editor.create()`.
 *
 * Monaco spins up language-service Web Workers. This build doesn't ship the per-language worker
 * bundles, so without a `getWorker` override Monaco tries to load a worker from a default URL that
 * 404s and emits an UNCAUGHT ErrorEvent on `window` (surfaces as "Uncaught [object Event]"). We
 * return a no-op inline worker: basic editing + syntax highlighting still work; only cross-model
 * IntelliSense/validation is skipped — which the node code editors don't need.
 *
 * `editor.ts`, which is where Monaco comes from, imports this first.
 */

if (typeof self !== 'undefined' && !self.MonacoEnvironment) {
  self.MonacoEnvironment = {
    getWorker() {
      const blob = new Blob(['self.onmessage = function() {}'], { type: 'application/javascript' })
      return new Worker(URL.createObjectURL(blob))
    },
  }
}

/**
 * Spread into every `monaco.editor.create()` options object.
 *
 * `editContext: false` keeps Monaco on its hidden `<textarea>`. Since 0.55 it otherwise takes keys
 * in Chrome through the EditContext API on a plain `<div>`, and the keys Monaco has no binding for
 * then look like canvas keys to everything that asks "is the user typing?" by checking for an
 * input, textarea or contenteditable: Vue Flow's Space-to-pan handler cancelled every Space, and
 * the canvas keyboard took Space and Enter in the Function node's inline editor, so neither could
 * be typed. The textarea is what Firefox and Safari use anyway.
 */
export const MONACO_TEXT_INPUT = { editContext: false } as const
