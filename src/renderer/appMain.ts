/** The editor app (main.ts loads this, or the player at /play). */
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import './engine/hybrid' // the Rust core, one of the engines to choose from
import { installEngine } from './services/engine'

// Styles
import './assets/styles/base.css'
import './assets/styles/components.css'

export function bootApp(): void {
  installEngine('rust')
  const app = createApp(App)
  app.use(createPinia())
  app.use(router)
  app.mount('#app')
}

// Dev-only visibility into cross-origin isolation (gates multi-threaded WASM for
// transformers.js / ONNX Runtime). If false in the browser, the COOP/COEP
// headers aren't reaching the page — check the deploy host (GitHub Pages can't
// set them; Netlify can) or the dev-server config.
if (import.meta.env.DEV) {
  console.info(
    `[LATCH] crossOriginIsolated=${typeof crossOriginIsolated !== 'undefined' ? crossOriginIsolated : 'unknown'} ` +
      `(SharedArrayBuffer ${typeof SharedArrayBuffer !== 'undefined' ? 'available' : 'unavailable'})`,
  )
}
