import { defineDeviceProfile } from '../../defineDeviceProfile'
import { PRINTER_NAME_PREFIXES, PRINTER_SERVICES } from '../../escpos/printerProtocols'

// BLE thermal printers: cat printers (GB01/GT01/MX/YT, service AE30/AF30, `51 78` protocol),
// Phomemo M02/T02 (FF00), YHK / WalkPrint, LuckPrinter rebrands (ORGBRO X3 Pods) and ESC/POS
// BLE-serial printers (FFF0, ISSC, Nordic UART, HM-10, 18F0). The adapter finds the service and
// the node picks the protocol (see services/ble/escpos/printerProtocols.ts).
//
// Recognition note (review correction): NUS, ISSC and FFE0 are GENERIC serial services used by
// many non-printer devices, so a printer is recognized only by a printer-specific service (FF00,
// AE30, AF30) or a printer name; the chooser still offers every printer name, and every service is
// requested so Web Bluetooth lets the adapter reach it.
const PHOMEMO_SERVICE = 0xff00
const CAT_SERVICE = 0xae30
const CAT2_SERVICE = 0xaf30

export default defineDeviceProfile({
  id: 'escpos-printer',
  label: 'Thermal printer',
  icon: 'printer',
  description: 'BLE thermal printer: cat printers (GB01, MX, YT), Phomemo M02/T02, YHK, ORGBRO X3 and ESC/POS BLE-serial printers.',
  match: {
    services: [PHOMEMO_SERVICE, CAT_SERVICE, CAT2_SERVICE],
    // Some T02s advertise as "Mr.in…" (the T02 drivers match it), and not FF00.
    namePrefix: ['GB0', 'GB2', 'GT0', 'GT2', 'YT0', 'MX0', 'MX1', 'MXW', 'YHK', 'M02', 'M03', 'M04', 'M110', 'M120', 'M200', 'M220', 'T02', 'Mr.in', 'Phomemo', 'X3', 'ORGBRO', 'PeriPage'],
  },
  request: {
    filters: [
      ...PRINTER_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
      { services: [PHOMEMO_SERVICE] },
      { services: [CAT_SERVICE] },
      { services: [CAT2_SERVICE] },
    ],
    optionalServices: PRINTER_SERVICES,
  },
  suggests: [{ nodeType: 'thermal-printer', label: 'Thermal Printer', primary: true }],
})
