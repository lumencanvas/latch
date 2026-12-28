// The entry of reading.js: what turns a text into what a voice reads, bundled for reading.rs to run in
// QuickJS: @hackbuild/speak's cutting and cleaning of it, as the app's Kokoro has it, and
// kokoro-js's phonemes. It leaves what reading.rs calls on `globalThis.__latchReading`.
// tests/unit/native/bundles.test.ts builds the bundle (`npm run native:bundles`) and fails while the
// one checked in is out of date.
import { SegmentCutter, estimateWordTimes, speakable } from '@hackbuild/speak'
import { phonemize } from './kokoro_text.js'

globalThis.__latchReading = {
  /**
   * `text` as `Speaker.say` takes it apart, for a voice whose `cutter` is this (madeVoice.ts's): each segment's words as they're read, where in the text it
   * starts and ends, and where each word is and when it's said, as a share of the segment's length.
   */
  segments(text, firstClause, maxChars) {
    const cutter = maxChars === undefined ? {} : { firstClause, maxChars }
    return new SegmentCutter(cutter).take(text, true).flatMap((seg) => {
      const read = speakable(seg.text)
      if (!read.text) return []
      const at = (i) => seg.start + read.map[Math.min(i, read.map.length - 1)]
      const words = estimateWordTimes(read.text, 1).map((w) => [at(w.start), w.t0])
      return [{ text: read.text, start: seg.start, end: seg.end, words }]
    })
  },
  /** Kokoro's phonemes for a voice whose id starts with `a` (US English) or `b` (UK English). */
  kokoro: (text, language) => phonemize(globalThis.__latchEspeak, text, language),
}
