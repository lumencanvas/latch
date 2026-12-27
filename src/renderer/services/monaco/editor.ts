/**
 * Monaco, with what LATCH edits in it: the editor's features and JavaScript's colours (MonacoEditor.vue
 * adds GLSL's). The package's own entry also brings some eighty languages, and the checkers of four with
 * their workers: 9 MB that never ran here (monacoEnv.ts). Over a megabyte still: only what's fetched when
 * an editor opens may import this.
 */
import './monacoEnv'
import 'monaco-editor/features/register.all.js'
import 'monaco-editor/languages/definitions/javascript/register.js'

export * from 'monaco-editor/editor/editor.api.js'
