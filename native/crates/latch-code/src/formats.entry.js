// The entry of formats.js: the app's src/renderer/services/data/formats.ts and the libraries it
// loads (papaparse, fast-xml-parser, yaml), bundled for formats.rs to run in QuickJS. It loads
// them as the app does (`loadFormat`; `__latchFormatsReady` settles when it has), then leaves what
// formats.rs calls on `globalThis.__latchFormats`. tests/unit/native/formatsBundle.test.ts builds the bundle
// (`npm run native:formats`) and fails while the one checked in is out of date.
import { formatLib, formatLoadError, loadFormat, parseCsv, parseXml, parseYaml, writeCsv, writeXml, writeYaml } from '@/services/data/formats'

const KINDS = ['csv', 'xml', 'yaml']

globalThis.__latchFormatsReady = Promise.all(KINDS.map((k) => loadFormat(k))).then(() => {
  globalThis.__latchFormats = {
    // `formatLoadError` for each format: why its library isn't there, or null.
    loadErrors: () => KINDS.map((k) => [k, formatLoadError(k)]),
    parseCsv: (text, o) => parseCsv(formatLib('csv'), text, o),
    writeCsv: (data, o) => writeCsv(formatLib('csv'), data, o),
    parseXml: (text) => parseXml(formatLib('xml'), text),
    writeXml: (data, pretty) => writeXml(formatLib('xml'), data, pretty),
    parseYaml: (text) => parseYaml(formatLib('yaml'), text),
    writeYaml: (data) => writeYaml(formatLib('yaml'), data),
  }
})
