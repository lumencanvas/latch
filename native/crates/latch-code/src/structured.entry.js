// The entry of structured.js: LLM → JSON's shape (src/renderer/registry/ai/llm-json/shape.ts) and
// the lenient reader it uses on replies (`parseLooseJSON`, @hackbuild/structured), bundled for
// llm_json.rs to run in QuickJS. A node's shape stays in here, by number, so a reply is checked
// against the object the app checks it against (a `__proto__` key in a shape sets its prototype,
// as in the browser). tests/unit/native/bundles.test.ts builds the bundle (`npm run
// native:bundles`) and fails while the one checked in is out of date.
import { parseLooseJSON } from '@hackbuild/structured'
import { problems, toSchema } from '@/registry/ai/llm-json/shape'

const shapes = new Map()
let next = 0

globalThis.__latchStructured = {
  // `toSchema(input)`: the shape's number and the schema; throws as toSchema does.
  shape(input) {
    const schema = toSchema(input)
    const id = next++
    shapes.set(id, schema)
    return [id, schema]
  },
  // A reply read against shape `id`: null when no JSON is in it, else the value and its problems.
  read(id, text) {
    const value = parseLooseJSON(text)
    return value === null ? null : [value, problems(shapes.get(id), value)]
  },
  // A shape no node holds any more.
  free(id) {
    shapes.delete(id)
  },
}
