import { Zip, ZipPassThrough } from 'fflate'

/**
 * A zip that stores the files as they are (they're PNG or JPEG already), made of the frames' own
 * Blobs: the zip adds only its headers to memory, not a second copy of every frame.
 */
export function storedZip(files: ReadonlyArray<{ name: string; data: Uint8Array; blob: Blob }>): Blob {
  const parts: BlobPart[] = []
  let current: { data: Uint8Array; blob: Blob } | null = null
  const zip = new Zip((err, chunk) => {
    if (err) throw err
    // fflate hands a stored file's bytes through untouched: use the Blob already holding them.
    parts.push(current && chunk === current.data ? current.blob : new Blob([chunk as Uint8Array<ArrayBuffer>]))
  })
  for (const f of files) {
    const entry = new ZipPassThrough(f.name)
    zip.add(entry)
    current = f
    entry.push(f.data, true)
    current = null
  }
  zip.end()
  return new Blob(parts, { type: 'application/zip' })
}
