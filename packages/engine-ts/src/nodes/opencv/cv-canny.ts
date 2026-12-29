import { defineNode } from '@/engine/defineNode'
import { cvCannyExecutor } from '../../executors/opencv'
import declaration from '@/registry/opencv/cv-canny/node'

export default defineNode({ ...declaration, executor: cvCannyExecutor })
