/** three.quarks (Particles 3D's library): imported on first use, so flows without particles don't load it. */
import { lazyModule } from '@/engine/lazyModule'

export const quarks = lazyModule('the particle library (three.quarks)', () => import('three.quarks'))
