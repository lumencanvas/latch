import { defineNode } from '@/engine/defineNode'
import { cvThresholdExecutor } from '../../executors/opencv'
import declaration from '@/registry/opencv/cv-threshold/node'

export default defineNode({ ...declaration, executor: cvThresholdExecutor })
