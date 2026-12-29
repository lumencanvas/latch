/** What a recorder node shows of its take this frame. */
export interface TakeNow {
  recording: boolean
  seconds: number
  /** The last file's name, and the file. */
  file: string
  take: Blob | null
  /** A take was finished since the last frame. */
  done: boolean
  status: string
}
