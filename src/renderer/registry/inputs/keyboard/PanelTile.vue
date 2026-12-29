<script setup lang="ts">
/** A Keyboard's tile: its keys, played. A press is held until a frame has seen it. */
import PianoKeyboard from '@/components/controls/PianoKeyboard.vue'
import { tileNumber, tileValue, type PanelTileProps } from '@/components/controlPanel/panelTile'
import { clearAfterAFrame } from '@/services/input/notePulse'

const props = defineProps<PanelTileProps>()

/** The keyboard's own border and padding. */
const FRAME = 12

function noteOn(note: number, velocity: number) {
  const { set } = props
  set({ note, velocity, gate: true, noteOn: true })
  clearAfterAFrame(props.node.id, () => set({ noteOn: false }))
}

function noteOff(note: number) {
  if (props.node.data?.note === note) props.set({ gate: false }) // a later key is still down otherwise
}
</script>

<template>
  <PianoKeyboard
    :num-keys="tileNumber(props, 'numKeys')"
    :start-octave="tileNumber(props, 'startOctave')"
    :octave-shift="tileNumber(props, 'octaveShift')"
    :include-black-keys="tileValue(props, 'includeBlackKeys') as boolean"
    :velocity-sensitive="tileValue(props, 'velocitySensitive') as boolean"
    :width="Math.max(40, width - FRAME)"
    :height="height"
    dark-mode
    @note-on="noteOn"
    @note-off="noteOff"
  />
</template>
