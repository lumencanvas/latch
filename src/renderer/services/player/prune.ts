/**
 * Each flow played keeps its own database (decision 8″); without pruning, every link ever opened
 * would leave one behind, sharing the site's storage quota with the viewer's library. The player
 * keeps the most recent few and deletes older ones when it starts, with the character memories kept
 * under their names. Only `latch-play-` databases and those memories are ever touched.
 */
import { MEMORY_DATABASE_PREFIX, PLAYER_DATABASE_PREFIX } from '@/services/storageScope'

export const RECENT_KEY = 'latch-play-recent'
export const KEEP_PLAYED = 12

type IDBLike = Pick<IDBFactory, 'deleteDatabase'> & { databases?: () => Promise<Array<{ name?: string }>> }

/** Record `current` as just played, and delete player databases older than the last KEEP_PLAYED. */
export async function prunePlayerStorage(current: string, idb: IDBLike = indexedDB, store: Storage = localStorage): Promise<string[]> {
  let recent: string[] = []
  try {
    const raw: unknown = JSON.parse(store.getItem(RECENT_KEY) || '[]')
    if (Array.isArray(raw)) recent = raw.filter((n): n is string => typeof n === 'string' && n.startsWith(PLAYER_DATABASE_PREFIX))
  } catch {
    /* unreadable: start the list again */
  }
  recent = [current, ...recent.filter((n) => n !== current)]
  const keep = new Set(recent.slice(0, KEEP_PLAYED))
  try {
    store.setItem(RECENT_KEY, JSON.stringify([...keep]))
  } catch {
    /* private mode */
  }
  let all: string[] = recent
  try {
    if (idb.databases) all = (await idb.databases()).map((d) => d.name ?? '')
  } catch {
    /* not listable here: prune what the list knows */
  }
  const drop = all.filter((n) => n.startsWith(PLAYER_DATABASE_PREFIX) && !keep.has(n))
  // A played flow's character memories are named from its database (characterMemory.memoryName).
  const memories = all.filter(
    (n) =>
      n.startsWith(MEMORY_DATABASE_PREFIX + PLAYER_DATABASE_PREFIX) &&
      !keep.has(n.slice(MEMORY_DATABASE_PREFIX.length).split(':')[0])
  )
  for (const name of [...drop, ...memories]) idb.deleteDatabase(name)
  return [...drop, ...memories]
}
