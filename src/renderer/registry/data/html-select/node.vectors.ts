/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): its wiring
 * (defaults, wired over typed, the empty page, the memo), on pages happy-dom reads as Chrome does.
 * How pages are read and matched is checked against Chrome itself: tests/chrome/htmlSelectCases.ts.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const LIST = '<ul><li><a href="/1">A</a></li><li><a href="/2"> B </a></li></ul><h1>Top</h1>'

export default defineVectors({
  sequences: [
    // The default selector (h1), then text, attributes, text again, and the same twice.
    [
      { inputs: { html: LIST }, controls: {} },
      { inputs: { html: LIST }, controls: { selector: 'li a' } },
      { inputs: { html: LIST }, controls: { selector: 'li a', attribute: 'href' } },
      { inputs: { html: LIST }, controls: { selector: 'li a', attribute: ' href ' } },
      { inputs: { html: LIST }, controls: { selector: 'li a' } },
      { inputs: { html: LIST }, controls: { selector: 'li a' } },
    ],
    // A wired selector wins over the typed one; nothing matching; a selector of spaces.
    [
      { inputs: { html: LIST, selector: 'li:last-child' }, controls: { selector: 'h1' } },
      { inputs: { html: LIST }, controls: { selector: 'table' } },
      { inputs: { html: LIST }, controls: { selector: '   ' } },
    ],
    // No page, a page, no page again; a number for a page.
    [
      { inputs: {}, controls: {} },
      { inputs: { html: '' }, controls: { selector: 'body' } },
      { inputs: { html: '<p>x</p>' }, controls: { selector: 'body' } },
      { inputs: { html: '' }, controls: { selector: 'body' } },
      { inputs: { html: 42 }, controls: { selector: 'body' } },
    ],
  ],
})
