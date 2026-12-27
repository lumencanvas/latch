import { defineNode } from '@/engine/defineNode'
import { cvCornersExecutor } from '../../executors/opencv'
import declaration from '@/registry/opencv/cv-corners/node'

export default defineNode({ ...declaration, executor: cvCornersExecutor })
