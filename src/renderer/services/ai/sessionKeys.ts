/**
 * transformers.js 4.3 builds a model's sessions by file name: Janus-Pro's language model is the file
 * `language_model`. But it lists the files to fetch, for its progress count, by session key, and that
 * session's key is `model`. A precision or device given per file missed `model` in that list, which
 * fell back to the CPU default and fetched `language_model_quantized.onnx` whole (1.24 GB) only to
 * read its size; the model never used it. Giving the session key the file's value makes both agree.
 *
 * Seq2Seq and Vision2Seq models (Moonshine) key their encoder file `encoder_model` as `model` too;
 * their precisions happen to equal the defaults, so they only fetched the right file by luck.
 */
const SESSION_KEY_OF_FILE: Readonly<Record<string, string>> = {
  language_model: 'model',
  encoder_model: 'model',
}

/** A per-file precision or device map with each file's session key added; anything else unchanged. */
export function withSessionKeys<T>(perFile: T): T {
  if (!perFile || typeof perFile !== 'object' || Array.isArray(perFile)) return perFile
  const out: Record<string, unknown> = { ...(perFile as Record<string, unknown>) }
  for (const [file, key] of Object.entries(SESSION_KEY_OF_FILE)) {
    if (file in out && !(key in out)) out[key] = out[file]
  }
  return out as T
}
