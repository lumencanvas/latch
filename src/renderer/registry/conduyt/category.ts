import { Cpu } from 'lucide-vue-next'
import { defineCategory } from '@/engine/defineCategory'

/**
 * CONDUYT: microcontrollers running CONDUYT firmware, over USB. A Board node holds the connection
 * and hands a `device` to one node per thing the board can do (pins, servo, NeoPixel, OLED…).
 */
export default defineCategory({ id: 'conduyt', label: 'CONDUYT', icon: Cpu, color: '#F97316' })
