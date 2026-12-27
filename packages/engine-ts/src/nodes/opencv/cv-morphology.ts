import { defineNode } from '@/engine/defineNode'
import { cvMorphologyExecutor } from '../../executors/opencv'
import declaration from '@/registry/opencv/cv-morphology/node'

export default defineNode({ ...declaration, executor: cvMorphologyExecutor })
