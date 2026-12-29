import * as Tone from 'tone'
import { DEFAULT_DEVICE, OpenDevices } from '@/services/openDevices'

async function listen(device: string): Promise<Tone.UserMedia> {
  const mic = new Tone.UserMedia()
  if (device === DEFAULT_DEVICE) return mic.open()
  await mic.open(device)
  if (mic.deviceId === device) return mic
  // Until it may listen, the browser doesn't tell one device from another, and Tone takes the
  // first. It takes the first for a device that isn't there, too.
  const meant = (await Tone.UserMedia.enumerateDevices()).find((d) => d.deviceId === device || d.label === device)
  return meant && meant.deviceId !== mic.deviceId ? mic.open(device) : mic
}

/**
 * The microphones, one a device. A closed one's output stays, silent, for what is still connected
 * to it to let go of.
 */
export const microphones = new OpenDevices<Tone.UserMedia>(listen, (mic) => mic.close())
