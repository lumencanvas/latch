/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Key Input
 * on the fake host, which plays key events on the window before frames. The node file's listener
 * keeps Last Key for as long as the page lives, so every key pressed here is in one story: one
 * after it would start with the key this one left.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  net: [
    [
      // Keys before the first frame: no listener yet, so nothing.
      { inputs: {}, controls: {}, net: [{ keyDown: 'ArrowRight' }, { keyDown: 'q' }] },
      { inputs: {}, controls: {}, net: [{ keyDown: 'ArrowRight' }] },
      // A repeat isn't a new press, but is the last key.
      { inputs: {}, controls: {}, net: [{ keyDown: 'ArrowRight' }, { keyDown: 'x' }, { keyUp: 'x' }] },
      // A capital is its letter (left against right: 0); Space is named Space.
      { inputs: {}, controls: {}, net: [{ keyDown: 'A' }] },
      { inputs: {}, controls: {}, net: [{ keyUp: 'ArrowRight' }, { keyDown: ' ' }] },
      // The last digit pressed, in the order first pressed since the last frame; then none.
      { inputs: {}, controls: {}, net: [{ keyDown: '7' }, { keyDown: '3' }, { keyUp: '7' }, { keyDown: '7' }] },
      { inputs: {}, controls: {} },
      { inputs: {}, controls: {}, net: [{ keyUp: '3' }, { keyUp: '7' }, { keyDown: '٣' }, { keyDown: '0' }] },
      // Arrows only: W is no axis. Enter as the custom key; smoothing eases the axes.
      { inputs: {}, controls: { keys: 'arrows', customKey: 'Enter', smoothing: 0.5 }, net: [{ keyUp: 'a' }, { keyDown: 'Enter' }, { keyDown: 'w' }] },
      { inputs: {}, controls: { keys: 'arrows', customKey: 'Enter', smoothing: 0.5 }, net: [{ keyDown: 'ArrowUp' }] },
      { inputs: {}, controls: { keys: 'arrows', customKey: 'Enter', smoothing: 0.5 } },
      { inputs: {}, controls: { keys: 'wasd', smoothing: 0.5 } },
      // Losing focus lets everything go; the eased axes come back to 0 and snap there.
      { inputs: {}, controls: { keys: 'both', smoothing: 0.9 }, net: [{ windowBlur: true }] },
      { inputs: {}, controls: { keys: 'both', smoothing: 0.9 } },
      { inputs: {}, controls: { keys: 'both', smoothing: 2 } },
      { inputs: {}, controls: { keys: 'both', smoothing: -1 }, net: [{ keyDown: 'd' }, { keyDown: 'S' }] },
      { inputs: {}, controls: { keys: 'both', smoothing: '0.5x' } },
      // An empty custom key is E; a capital E is it; a long name isn't lower-cased.
      { inputs: {}, controls: { customKey: '' }, net: [{ keyUp: 'd' }, { keyUp: 's' }, { keyDown: 'E' }] },
      { inputs: {}, controls: { customKey: 'SHIFT' }, net: [{ keyDown: 'Shift' }] },
      { inputs: {}, controls: { customKey: 'Shift' } },
      // One UTF-16 unit is lower-cased even when it becomes two (İ → i̇); an emoji is two units.
      { inputs: {}, controls: { customKey: 'İ' }, net: [{ keyDown: 'İ' }, { keyDown: '😀' }] },
      { inputs: {}, controls: { customKey: '😀' }, net: [{ keyUp: 'i̇' }] },
      // One character but two UTF-16 units (Deseret 𐐀): not lower-cased, so 𐐨 isn't it.
      { inputs: {}, controls: { customKey: '𐐨' }, net: [{ keyDown: '𐐀' }] },
      { inputs: {}, controls: { customKey: '𐐀' } },
      { inputs: {}, controls: { customKey: 7 }, net: [{ keyDown: '7' }, { keyDown: 'Dead' }, { keyUp: 'Shift' }] },
      { inputs: {}, controls: { keys: 'nonsense', customKey: null }, net: [{ keyDown: 'ArrowLeft' }, { keyDown: 'ArrowDown' }] },
    ],
  ],
})
