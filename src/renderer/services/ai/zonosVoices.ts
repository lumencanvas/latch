/**
 * What ZONOS3 Mini speaks as, reads and feels (`zonos.ts` runs it): its preset voices, its languages
 * and its moods, for the nodes' choices, and a cloned voice as nodes hand it on.
 */

/** How many numbers a voice is. */
export const VOICE_SIZE = 192

/** Its preset voices, by their file in the weights' `voices/`, American and British English first. */
export const ZONOS_VOICES: Array<{ value: string; label: string }> = [
  ['English/Savannah_en-American_F_1', 'Savannah (US, female)'],
  ['English/Wyatt_en-American_M_1', 'Wyatt (US, male)'],
  ['English/Imogen_en-British_F_1', 'Imogen (UK, female)'],
  ['English/Rupert_en-British_M_1', 'Rupert (UK, male)'],
  ['English/Cillian_en-Irish_M_1', 'Cillian (Irish, male)'],
  ['English/Jett_en-energetic_M_1', 'Jett (energetic, male)'],
  ['English/Thaddeus_en-announcervoice_M_1', 'Thaddeus (announcer, male)'],
  ['English/Willow_en-asrm_F_1', 'Willow (whispery, female)'],
  ['English/Morgana_en-witch_F_1', 'Morgana (witch, female)'],
  ['English/Sakura_en-anime_F_1', 'Sakura (anime, female)'],
  ['French/Gaspard_fr_M_1', 'Gaspard (French, male)'],
  ['German/Liesel_de_F_1', 'Liesel (German, female)'],
  ['German/Wolfgang_de_M_1', 'Wolfgang (German, male)'],
  ['Hindi/Ananya_hi_F_1', 'Ananya (Hindi, female)'],
  ['Hindi/Arjun_hi_M_1', 'Arjun (Hindi, male)'],
  ['Italian/Ginevra_it_F_1', 'Ginevra (Italian, female)'],
  ['Italian/Lorenzo_it_M_1', 'Lorenzo (Italian, male)'],
  ['Korean/Seoyeon_ko_F_1', 'Seoyeon (Korean, female)'],
  ['Korean/Minjun_ko_M_1', 'Minjun (Korean, male)'],
  ['Mandarin Chinese/Meilin_zh-energetic_F_1', 'Meilin (Mandarin, female)'],
  ['Mandarin Chinese/Haoran_zh-energetic_M_1', 'Haoran (Mandarin, male)'],
  ['Portuguese/Leonor_pt_F_1', 'Leonor (Portuguese, female)'],
  ['Portuguese/Thiago_pt_M_1', 'Thiago (Portuguese, male)'],
  ['Spanish/Ximena_es_F_1', 'Ximena (Spanish, female)'],
  ['Spanish/Rodrigo_es_M_1', 'Rodrigo (Spanish, male)'],
  ['Telugu/Sravya_te_F_1', 'Sravya (Telugu, female)'],
  ['Telugu/Chaitanya_te_M_1', 'Chaitanya (Telugu, male)'],
].map(([value, label]) => ({ value, label }))

/** The languages it reads, as its registry has them. */
export const ZONOS_LANGUAGES: Array<{ value: string; label: string }> = [
  ['en_us', 'English (US)'], ['en_gb', 'English (UK)'], ['ar', 'Arabic'], ['bn', 'Bengali'], ['bg', 'Bulgarian'],
  ['cs', 'Czech'], ['da', 'Danish'], ['nl', 'Dutch'], ['fi', 'Finnish'], ['fr_fr', 'French'], ['ka', 'Georgian'],
  ['de', 'German'], ['el', 'Greek'], ['gu', 'Gujarati'], ['he', 'Hebrew'], ['hi', 'Hindi'], ['hu', 'Hungarian'],
  ['id', 'Indonesian'], ['it', 'Italian'], ['ja', 'Japanese'], ['kn', 'Kannada'], ['ko', 'Korean'], ['ms', 'Malay'],
  ['ml', 'Malayalam'], ['cmn', 'Mandarin'], ['mr', 'Marathi'], ['no', 'Norwegian'], ['or', 'Odia'], ['pl', 'Polish'],
  ['pt_br', 'Portuguese'], ['pa', 'Punjabi'], ['ro', 'Romanian'], ['ru', 'Russian'], ['sk', 'Slovak'], ['es', 'Spanish'],
  ['sv', 'Swedish'], ['tl', 'Tagalog'], ['ta', 'Tamil'], ['te', 'Telugu'], ['th', 'Thai'], ['tr', 'Turkish'],
  ['uk', 'Ukrainian'], ['ur', 'Urdu'], ['vi', 'Vietnamese'],
].map(([value, label]) => ({ value, label }))

/** Its moods: the direction each is, and how much of it its makers found does it (more bends the voice). */
export const ZONOS_DIRECTIONS: Record<string, [direction: string, dose: number]> = {
  happy: ['emotions.happy', 4],
  sad: ['emotions.sad', 6],
  angry: ['emotions.angry', 4],
  calm: ['emotions.serene', 4],
  scared: ['emotions.scared', 12],
  confused: ['emotions.confused', 3],
}
export const ZONOS_MOODS: Array<{ value: string; label: string }> = [
  { value: '', label: 'As it reads' },
  ...Object.keys(ZONOS_DIRECTIONS).map((m) => ({ value: m, label: m[0].toUpperCase() + m.slice(1) })),
]

// ---- a cloned voice ----

/** A cloned voice on a wire. The numbers are its model's own, and only that model can speak as them. */
export interface ClonedVoice {
  type: 'voice'
  engine: 'zonos3-mini'
  embedding: number[]
}

export function clonedVoiceOf(embedding: number[]): ClonedVoice {
  return { type: 'voice', engine: 'zonos3-mini', embedding }
}

export function isClonedVoice(v: unknown): v is ClonedVoice {
  const c = v as Partial<ClonedVoice> | null | undefined
  return (
    c?.type === 'voice' && c.engine === 'zonos3-mini' && Array.isArray(c.embedding) &&
    c.embedding.length === VOICE_SIZE && c.embedding.every((n) => Number.isFinite(n))
  )
}

/** Starts a voice that is its own numbers, not a preset's file. */
export const CLONE = 'clone:'

export function base64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

/** Who speaks (`ZonosVoice.voice`): the cloned voice, when there is one, else the preset. */
export function zonosVoiceOf(cloned: unknown, preset: unknown): string {
  if (isClonedVoice(cloned)) return CLONE + base64(new Uint8Array(Float32Array.from(cloned.embedding).buffer))
  return typeof preset === 'string' && preset ? preset : ZONOS_VOICES[0].value
}
