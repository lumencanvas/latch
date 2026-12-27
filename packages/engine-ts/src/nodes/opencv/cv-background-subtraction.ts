import { defineNode } from '@/engine/defineNode'
import { cvBackgroundSubtractionExecutor } from '../../executors/opencv'
import declaration from '@/registry/opencv/cv-background-subtraction/node'

export default defineNode({ ...declaration, executor: cvBackgroundSubtractionExecutor })
