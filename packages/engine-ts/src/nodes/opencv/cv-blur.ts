import { defineNode } from '@/engine/defineNode'
import { cvBlurExecutor } from '../../executors/opencv'
import declaration from '@/registry/opencv/cv-blur/node'

export default defineNode({ ...declaration, executor: cvBlurExecutor })
