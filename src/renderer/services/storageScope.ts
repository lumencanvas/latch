/**
 * Which IndexedDB database this page uses. The editor uses `latch` (your library: flows, files,
 * settings, Store values). The player (roadmap decision 8′e) gets a database of its own for each
 * flow it plays, named from a hash of the flow, so a flow someone sent you can't read or change
 * your library, and two shared flows can't read each other's Store values.
 *
 * On the player page the name is unset until the player has hashed its flow: opening the database
 * before then throws (fails closed) instead of falling back to the library. A phone remote's page
 * keeps nothing, so there it always throws.
 */
import { isPlayerPage } from '@/player/route'
import { isRemotePage } from '@/remote/route'

export const LIBRARY_DATABASE = 'latch'
export const PLAYER_DATABASE_PREFIX = 'latch-play-'
/**
 * What @hackbuild/memory names a character memory's database: this, then the memory's name, which
 * starts with the database name above (`latch:` or `latch-play-<hash>:`), so a played flow's
 * memories are its own and go when the player prunes its database.
 */
export const MEMORY_DATABASE_PREFIX = 'hackbuild-memory:'

let name: string | null = isPlayerPage() || isRemotePage() ? null : LIBRARY_DATABASE

export function databaseName(): string {
  if (name === null) throw new Error('Storage opened before it was scoped: the library is the editor’s alone')
  return name
}

/** The player's flow, by its hash (hex): from now on storage is that flow's alone. */
export function scopeStorageToFlow(hash: string): string {
  if (!/^[0-9a-f]{16,64}$/.test(hash)) throw new Error('Not a flow hash')
  name = PLAYER_DATABASE_PREFIX + hash
  return name
}

/** Test-only: set the name directly (null = the player before scoping). */
export function __setDatabaseNameForTest(n: string | null): void {
  name = n
}
