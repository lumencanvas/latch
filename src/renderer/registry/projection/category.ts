import { Projector } from '@lucide/vue'
import { defineCategory } from '@/engine/defineCategory'

/** Projection Mapping: fitting an output to the surfaces and projectors it lands on. */
export default defineCategory({
  id: 'projection',
  label: 'Projection Mapping',
  icon: Projector,
  color: '#A16207',
  essentials: ['corner-pin', 'mesh-warp', 'edge-blend'],
})
