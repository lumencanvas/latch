import { PersonStanding } from 'lucide-vue-next'
import { defineCategory } from '@/engine/defineCategory'

/** Characters (parity plan Phase 6, roadmap decision 15): avatars and the nodes that bring them to life. */
export default defineCategory({ id: 'characters', label: 'Characters', icon: PersonStanding, color: '#F43F5E', essentials: ['avatar'] })
