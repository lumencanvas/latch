import { defineNode } from '@/engine/defineNode'
import { cvContoursExecutor } from '../../executors/opencv'
import declaration from '@/registry/opencv/cv-contours/node'

export default defineNode({ ...declaration, executor: cvContoursExecutor })
