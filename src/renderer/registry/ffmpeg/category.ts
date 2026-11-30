import { Film } from 'lucide-vue-next'
import { defineCategory } from '@/engine/defineCategory'

/** FFmpeg (node parity plan, 4.8): media conversion with ffmpeg.wasm, in the browser and desktop. */
export default defineCategory({ id: 'ffmpeg', label: 'FFmpeg', icon: Film, color: '#0891B2' })
