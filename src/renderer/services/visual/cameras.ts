import { DEFAULT_DEVICE, OpenDevices } from '@/services/openDevices'

const stop = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop())

async function film(device: string): Promise<HTMLVideoElement> {
  // `ideal`, not `exact`: a camera that isn't there is the default, not an OverconstrainedError.
  const constraints: MediaTrackConstraints = { width: { ideal: 640 }, height: { ideal: 480 } }
  if (device !== DEFAULT_DEVICE) constraints.deviceId = { ideal: device }
  const stream = await navigator.mediaDevices.getUserMedia({ video: constraints })
  const video = document.createElement('video')
  video.srcObject = stream
  video.playsInline = true
  video.muted = true
  try {
    await video.play()
  } catch (e) {
    stop(stream)
    throw e
  }
  return video
}

/** The cameras that Webcam nodes show, one a device, each playing in a `<video>`. */
export const cameras = new OpenDevices<HTMLVideoElement>(film, (video) => {
  stop(video.srcObject as MediaStream)
  video.srcObject = null
})
