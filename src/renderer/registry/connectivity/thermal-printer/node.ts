import { markRaw } from 'vue'
import { defineNode } from '@/engine/defineNode'
import { pressWhilePlaying } from '@/engine/nodePresses'
import type { NodeDefinition } from '@/stores/nodes'
import { PRINTER_PROTOCOLS } from '@/services/ble/escpos/printerProtocols'
import PrintPreview from './PrintPreview.vue'

const definition: NodeDefinition = {
  id: 'thermal-printer',
  name: 'Thermal Printer',
  version: '1.0.0',
  category: 'devices',
  alsoIn: ['outputs'],
  description: 'Print images, textures, or text to a Bluetooth thermal printer (cat printers, Phomemo, YHK, ORGBRO and ESC/POS), with a live dithered preview',
  icon: 'printer',
  platforms: ['web', 'electron'],
  requires: ['bluetooth'],
  component: markRaw(PrintPreview),
  inputs: [
    { id: 'image', type: 'texture', label: 'Image' },
    { id: 'text', type: 'string', label: 'Text' },
    { id: 'print', type: 'trigger', label: 'Print' },
    { id: 'feed', type: 'trigger', label: 'Feed' },
  ],
  outputs: [
    { id: 'connected', type: 'boolean', label: 'Connected' },
    { id: 'ready', type: 'boolean', label: 'Ready' },
    { id: 'printing', type: 'boolean', label: 'Printing' },
    { id: 'status', type: 'string', label: 'Status' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'deviceId', type: 'ble-pair', label: 'Device ID', default: '', props: { placeholder: 'Set by "Add Bluetooth Device"' } },
    { id: 'protocol', type: 'select', label: 'Printer', default: 'auto', description: 'The language it speaks. Auto goes by its name and service: YHK… is YHK, GB01 and MX are cat printers, FF00 is Phomemo', props: { options: [
      { label: 'Auto', value: 'auto' },
      ...PRINTER_PROTOCOLS,
    ] } },
    { id: 'transport', type: 'select', label: 'Transport', default: 'auto', description: 'The Bluetooth service it prints over. Auto takes the first it has', props: { options: [
      { label: 'Auto', value: 'auto' },
      { label: 'Cat (AE30)', value: 'cat' },
      { label: 'Phomemo (FF00)', value: 'phomemo' },
      { label: 'ESC/POS (FFF0)', value: 'fff0' },
      { label: 'ESC/POS (18F0)', value: 'x18f0' },
      { label: 'BLE serial (ISSC)', value: 'issc' },
      { label: 'Nordic UART', value: 'nus' },
      { label: 'BLE serial (HM-10)', value: 'hm10' },
    ] } },
    { id: 'flip', type: 'toggle', label: 'Flip 180°', default: false, description: 'Turn the print over, if it comes out upside down' },
    { id: 'darkness', type: 'slider', label: 'Darkness', default: 50, description: 'Print heat or density: darker is slower', props: { min: 1, max: 100, step: 1 } },
    { id: 'pace', type: 'select', label: 'Pace', default: '28', description: 'Time between chunks sent: if the bottom of a print breaks into noise, go slower', props: { options: [
      { label: 'Fast', value: '12' },
      { label: 'Normal', value: '18' },
      { label: 'Reliable', value: '28' },
      { label: 'Slowest', value: '44' },
    ] } },
    { id: 'width', type: 'select', label: 'Width', default: '384', props: { options: [
      { label: '384 px (58 mm)', value: '384' },
      { label: '576 px (80 mm)', value: '576' },
    ] } },
    { id: 'dither', type: 'select', label: 'Dither', default: 'floyd', props: { options: [
      { label: 'Floyd–Steinberg', value: 'floyd' },
      { label: 'Atkinson', value: 'atkinson' },
      { label: 'Ordered', value: 'ordered' },
      { label: 'Threshold', value: 'threshold' },
    ] } },
    { id: 'threshold', type: 'number', label: 'Threshold', default: 128, props: { min: 1, max: 254, step: 1 } },
    { id: 'fontSize', type: 'number', label: 'Text Size', default: 24, props: { min: 10, max: 64, step: 2 } },
    { id: 'feedLines', type: 'number', label: 'Feed Lines', default: 3, props: { min: 0, max: 40, step: 1 } },
  ],
  tags: ['printer', 'thermal', 'escpos', 'receipt', 'bluetooth', 'ble', 'phomemo', 'cat printer', 'yhk', 'gb01', 'orgbro', 'print', 'photo booth'],
  info: {
    overview: 'Prints an image, a live texture (shader/webcam/render), or text to a Bluetooth thermal printer: cat printers (GB01, GT01, MX, YT), Phomemo M02/T02, YHK / WalkPrint, LuckPrinter rebrands (ORGBRO X3 Pods) and ESC/POS BLE-serial printers. The preview shows the exact 1-bit dithered output; trigger Print to send it.',
    tips: [
      'Click "Pair device…" on this node to bind a printer, or use the "Add Bluetooth Device" panel to drop a pre-bound node.',
      'Wire a shader or webcam texture into Image to print live visuals; try the Atkinson dither for photos.',
      'The preview IS the print — what you see dithered is exactly what the printer lays down.',
      'The line under the title names the printer and how LATCH talks to it. If nothing prints, try another Printer; if it prints upside down, turn on Flip 180°; if the bottom breaks into noise, set Pace slower.',
      'Darkness sets the heat on cat printers, the density on ESC/POS, YHK and LuckPrinter ones; the MXW01 has no setting LATCH knows of.',
      'A printer paired before LATCH knew its service may need pairing again, so the browser lets LATCH use it.',
      'Print takes the picture there at the press. Pressed while the printer is connecting or busy, it prints next; pressed again before then, the latest press is the one it prints.',
    ],
    pairsWith: ['webcam', 'shader', 'text', 'trigger', 'image-loader'],
  },
}

export default defineNode({
  definition,
  actions: {
    /** The preview's Print button. */
    print: (nodeId) => pressWhilePlaying(nodeId, 'print', 'Printing…', 'Play the flow to print'),
  },
})
