import { defineNode } from '@/engine/defineNode'
import { snapshotExecutor } from '../../shared/visual/shared'
import declaration from '@/registry/visual/snapshot/node'

export default defineNode({ ...declaration, executor: snapshotExecutor })
