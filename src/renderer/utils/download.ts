/** Saving a file through the browser's download (flows, the player file, recordings). */

/** A name made for a file: lower case, words joined by `-`; `flow` when nothing is left. */
export function fileSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'flow'
}

/** Download `blob` as `name`. Its URL lives a minute, so a download that starts late isn't cut off. */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Download `text` as `name`, of MIME type `type`. */
export function downloadText(text: string, name: string, type: string): void {
  downloadBlob(new Blob([text], { type }), name)
}
