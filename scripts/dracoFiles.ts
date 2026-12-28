/**
 * three's DRACOLoader names every decoder three comes with, and a build copies in what a module
 * names: 1 MB nothing asks for, because LATCH gives the loader glTF's decoder itself
 * (`src/renderer/services/visual/draco.ts`). This takes the names out.
 */
import type { Plugin } from 'vite'

const NAMED = /new URL\( '\.\.\/libs\/draco\/[^']+', import\.meta\.url \)\.toString\(\)/g

export function noUnusedDracoFiles(): Plugin {
  return {
    name: 'latch:no-unused-draco-files',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      return id.split('?')[0].endsWith('/loaders/DRACOLoader.js') ? { code: code.replace(NAMED, "''"), map: null } : undefined
    },
  }
}
