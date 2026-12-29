/** Voices for the Rust nodes: the system's (`speechSynthesis`), and those made as samples (Kokoro, once it's agreed to, and Zonos3 mini). */
import { kokoroAgreed } from '@/services/ai/kokoro'
import { textToSpeechService } from '@/services/ai/TextToSpeechService'
import { madeVoices, playVoice, type VoiceAsk, type VoiceNow } from '@/registry/ai/text-to-speech/madeVoice'

type SpeechEvent = { start: number } | { word: number } | { ended: true } | { failed: true }

export class SpeechHost {
  private readonly reported = new Map<number, SpeechEvent[]>()
  private made = 0

  supported(): boolean {
    return textToSpeechService.isSupported()
  }

  /** The utterance's number, 0 when nothing speaks. Throws as the browser does (a rate it refuses). */
  speak(text: string, opts: { rate: number; pitch: number; volume: number; voiceName: string }): number {
    // One speaks at a time: an earlier one's late reports are nobody's.
    this.reported.clear()
    const events: SpeechEvent[] = []
    const utterance = textToSpeechService.speak(text, {
      ...opts,
      onstart: () => events.push({ start: performance.now() }),
      onboundary: (word) => events.push({ word }),
      onend: () => events.push({ ended: true }),
      onerror: () => events.push({ failed: true }),
    })
    if (!utterance) return 0
    this.reported.set(++this.made, events)
    return this.made
  }

  cancel(): void {
    textToSpeechService.cancel()
  }

  /** What utterance `id` reported since it was last asked, in order. */
  events(id: number): SpeechEvent[] {
    return this.reported.get(id)?.splice(0) ?? []
  }

  kokoroAgreed(): boolean {
    return kokoroAgreed()
  }

  voice(node: string, ask: VoiceAsk): VoiceNow {
    return playVoice(node, ask)
  }

  voiceDrop(node: string): void {
    madeVoices.delete(node)
  }
}
