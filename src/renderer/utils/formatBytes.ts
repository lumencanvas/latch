/** A size as people read one: "3 KB", "1.4 MB", "12 MB", "2.3 GB". Counted in thousands, as download pages and Macs do. */
export function formatBytes(bytes: number): string {
  if (bytes < 999_500) return `${bytes > 0 ? Math.max(1, Math.round(bytes / 1e3)) : 0} KB`
  if (bytes < 999.5e6) return `${bytes < 9.95e6 ? Number((bytes / 1e6).toFixed(1)) : Math.round(bytes / 1e6)} MB`
  return `${Number((bytes / 1e9).toFixed(1))} GB`
}
