import { defineNode } from '@/engine/defineNode'
import { cvGrayscaleExecutor } from '../../executors/opencv'
import declaration from '@/registry/opencv/cv-grayscale/node'

export default defineNode({ ...declaration, executor: cvGrayscaleExecutor })
