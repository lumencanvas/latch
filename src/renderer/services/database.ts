import Dexie, { type Table } from 'dexie'
import type { Node, Edge } from '@vue-flow/core'
import type { BaseConnectionConfig } from '@/services/connections/types'
import { hasUnsealed, openConnections, sealConnections } from '@/services/connections/sealedSecrets'
import { databaseName } from '@/services/storageScope'

/**
 * Database schema for persisted flow data
 */
export interface PersistedFlow {
  id: string
  name: string
  description: string
  nodes: Node[]
  edges: Edge[]
  connections?: BaseConnectionConfig[]
  createdAt: Date
  updatedAt: Date
  /** Shown as a tab (false = closed, kept in the library). Missing on older saves = open. */
  open?: boolean
  /** Keep running while the window is hidden (E10). Missing = off. */
  runInBackground?: boolean
  /** Control Panel: exposed controls + tile layouts (E4). Missing = none. */
  controlPanel?: { exposed: unknown[]; layout: unknown[] }
  /** Node presets and scenes (2.3). Missing = none. */
  presets?: Record<string, unknown[]>
  scenes?: unknown[]
  /** MIDI and key mappings (2.4). Missing = none. */
  bindings?: unknown[]
  /** Recorded control motion (8.3). Missing = none. */
  motions?: unknown[]
}

export interface AppSettings {
  id: string // Always 'settings'
  theme: 'light' | 'dark' | 'system'
  showMinimap: boolean
  showGrid: boolean
  snapToGrid: boolean
  gridSize: number
  sidebarWidth: number
  lastOpenedFlowId: string | null
  // AI Model settings
  aiAutoLoadModels?: string[] // List of "task:modelId" keys to auto-load on startup
  aiSelectedModels?: Record<string, string> // Task ID -> selected model ID
  aiUseWebGPU?: boolean
  /** Run AI models on the CPU only (skip WebGPU rungs). Replaces aiUseWebGPU, whose old default was off. */
  aiPreferCpu?: boolean
  aiUseBrowserCache?: boolean
}

/**
 * Asset types supported
 */
export type AssetType = 'image' | 'video' | 'audio' | 'rom'

/**
 * Asset schema for media library
 */
export interface Asset {
  id: string
  name: string
  type: AssetType
  mimeType: string
  size: number
  data?: Blob // Web: stored in IndexedDB
  path?: string // Electron: filesystem path
  thumbnail?: Blob
  width?: number // For images/video
  height?: number // For images/video
  duration?: number // For audio/video
  createdAt: Date
  updatedAt: Date
  tags: string[]
}

/** A value kept by a Store node (node parity plan, 4.4). `scope` is a flow id, or '*' for all flows. */
export interface StoredValue {
  /** `${scope}:${key}` */
  id: string
  scope: string
  key: string
  value: unknown
  updatedAt: Date
}

/** A custom node added in the browser app: its two files, as they load. The desktop app has a folder. */
export interface StoredNode {
  /** The definition's own id. */
  id: string
  definition: unknown
  /** The executor, as JavaScript (a TypeScript one with its types taken off)… */
  code?: string
  /** …or as WebAssembly. */
  wasm?: Uint8Array
  /** Its folder on this computer, when that's read again as it's saved (services/customNodes/linkedFolders.ts). */
  link?: FolderLink
  addedAt: Date
}

export interface FolderLink {
  /** The folder that was picked: the node's, or one it's in. */
  root: FileSystemDirectoryHandle
  /** The way from there to the node's: '' or 'my-smooth/'. */
  path: string
  /** Its files' dates and sizes when it last loaded (`stampOf`). */
  stamp: string
}

/**
 * Dexie database class for Latch
 */
class LatchDatabase extends Dexie {
  flows!: Table<PersistedFlow, string>
  settings!: Table<AppSettings, string>
  assets!: Table<Asset, string>
  store!: Table<StoredValue, string>
  customNodes!: Table<StoredNode, string>

  constructor() {
    // 'latch' in the editor; a database of the flow's own in the player (services/storageScope.ts).
    super(databaseName())

    // Version 1 schema
    this.version(1).stores({
      flows: 'id, name, createdAt, updatedAt',
      settings: 'id',
    })

    // Version 2 schema - add assets table
    this.version(2).stores({
      flows: 'id, name, createdAt, updatedAt',
      settings: 'id',
      assets: 'id, name, type, mimeType, createdAt, updatedAt, *tags',
    })

    // Version 3 - add the Store node's table (additive: existing tables are untouched)
    this.version(3).stores({
      flows: 'id, name, createdAt, updatedAt',
      settings: 'id',
      assets: 'id, name, type, mimeType, createdAt, updatedAt, *tags',
      store: 'id, scope, updatedAt',
    })

    // Version 4 - custom nodes added in the browser (additive; a version lists only what it changes)
    this.version(4).stores({ customNodes: 'id' })
  }
}

// Singleton database instance
export const db = new LatchDatabase()

/** A stored flow with its connections' secrets as they were typed (desktop: sealedSecrets.ts). */
async function opened(flow: PersistedFlow): Promise<PersistedFlow> {
  return flow.connections ? { ...flow, connections: await openConnections(flow.id, flow.connections) } : flow
}

/** Seals a stored flow's secrets from before they were sealed. Flows load all the same if it can't. */
async function sealStored({ id, connections }: PersistedFlow): Promise<void> {
  if (!connections || !hasUnsealed(connections)) return
  try {
    await db.flows.update(id, { connections: await sealConnections(id, connections) })
  } catch (e) {
    console.warn('[Database] Stored secrets could not be sealed:', e)
  }
}

/**
 * Flow persistence operations
 */
export const flowStorage = {
  /**
   * Get all flows
   */
  async getAll(): Promise<PersistedFlow[]> {
    const stored = await db.flows.toArray()
    for (const flow of stored) await sealStored(flow)
    return Promise.all(stored.map(opened))
  },

  /**
   * Get a flow by ID
   */
  async getById(id: string): Promise<PersistedFlow | undefined> {
    const flow = await db.flows.get(id)
    return flow && opened(flow)
  },

  /**
   * Save a flow (create or update)
   */
  async save(flow: PersistedFlow): Promise<void> {
    await db.flows.put(flow.connections ? { ...flow, connections: await sealConnections(flow.id, flow.connections) } : flow)
  },

  /**
   * Delete a flow
   */
  async delete(id: string): Promise<void> {
    await db.flows.delete(id)
  },

  /**
   * Delete all flows
   */
  async deleteAll(): Promise<void> {
    await db.flows.clear()
  },
}

/**
 * Settings persistence operations
 */
export const settingsStorage = {
  /**
   * Get app settings
   */
  async get(): Promise<AppSettings | undefined> {
    return db.settings.get('settings')
  },

  /**
   * Save app settings
   */
  async save(settings: Omit<AppSettings, 'id'>): Promise<void> {
    await db.settings.put({ ...settings, id: 'settings' })
  },

  /**
   * Get default settings
   */
  getDefaults(): Omit<AppSettings, 'id'> {
    return {
      theme: 'light',
      showMinimap: true,
      showGrid: true,
      snapToGrid: true,
      gridSize: 20,
      sidebarWidth: 280,
      lastOpenedFlowId: null,
      aiAutoLoadModels: [],
      aiSelectedModels: {},
      aiUseWebGPU: false,
      aiUseBrowserCache: true,
    }
  },
}

/** The custom nodes added in this browser. */
export const customNodeStorage = {
  ids: (): Promise<string[]> => db.customNodes.toCollection().primaryKeys(),
  all: (): Promise<StoredNode[]> => db.customNodes.toArray(),
  get: (id: string): Promise<StoredNode | undefined> => db.customNodes.get(id),
  save: (node: StoredNode): Promise<string> => db.customNodes.put(node),
  delete: (id: string): Promise<void> => db.customNodes.delete(id),
}

/**
 * Asset persistence operations
 */
export const assetStorage = {
  /**
   * Get all assets
   */
  async getAll(): Promise<Asset[]> {
    return db.assets.toArray()
  },

  /**
   * Get assets by type
   */
  async getByType(type: AssetType): Promise<Asset[]> {
    return db.assets.where('type').equals(type).toArray()
  },

  /**
   * Get an asset by ID
   */
  async getById(id: string): Promise<Asset | undefined> {
    return db.assets.get(id)
  },

  /**
   * Save an asset (create or update)
   */
  async save(asset: Asset): Promise<void> {
    await db.assets.put(asset)
  },

  /**
   * Delete an asset
   */
  async delete(id: string): Promise<void> {
    await db.assets.delete(id)
  },

  /**
   * Delete all assets
   */
  async deleteAll(): Promise<void> {
    await db.assets.clear()
  },

  /**
   * Search assets by name
   */
  async searchByName(query: string): Promise<Asset[]> {
    const lowerQuery = query.toLowerCase()
    return db.assets
      .filter((asset) => asset.name.toLowerCase().includes(lowerQuery))
      .toArray()
  },

  /**
   * Get assets by tags
   */
  async getByTags(tags: string[]): Promise<Asset[]> {
    return db.assets
      .where('tags')
      .anyOf(tags)
      .distinct()
      .toArray()
  },

  /**
   * Get total size of all assets
   */
  async getTotalSize(): Promise<number> {
    const assets = await db.assets.toArray()
    return assets.reduce((sum, asset) => sum + asset.size, 0)
  },

  /**
   * Get count of assets by type
   */
  async getCountByType(): Promise<Record<AssetType, number>> {
    const assets = await db.assets.toArray()
    return assets.reduce(
      (acc, asset) => {
        acc[asset.type] = (acc[asset.type] || 0) + 1
        return acc
      },
      { image: 0, video: 0, audio: 0 } as Record<AssetType, number>
    )
  },
}

/**
 * Initialize database with default data if empty
 */
export async function initializeDatabase(): Promise<void> {
  // Check if settings exist, create defaults if not
  const settings = await settingsStorage.get()
  if (!settings) {
    await settingsStorage.save(settingsStorage.getDefaults())
  }
}
