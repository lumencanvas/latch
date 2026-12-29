import { defineNode } from '@/engine/defineNode'
import { cvOpticalFlowExecutor } from '../../executors/opencv'
import declaration from '@/registry/opencv/cv-optical-flow/node'

export default defineNode({ ...declaration, executor: cvOpticalFlowExecutor })
