/**
 * The page as the Rust nodes' host: what `latch-wasm/src/page_net/` calls, each call answered by
 * the service the TypeScript node of the same kind calls. One class here for each domain, with the
 * Rust module of the same name on the other side.
 */
import { AgentsHost } from './agents'
import { AiHost } from './ai'
import { AudioHost } from './audio'
import { BluetoothHost } from './bluetooth'
import { CanvasTextures } from './canvases'
import { CaptureHost } from './capture'
import { ChatHost } from './chat'
import { CodecsHost } from './codecs'
import { ConnectionsHost } from './connections'
import { CvHost } from './cv'
import { DeckHost } from './deck'
import { EmulatorsHost } from './emulators'
import { FetchHost } from './fetch'
import { FfmpegHost } from './ffmpeg'
import { FileAccessHost } from './fileAccess'
import { FilesHost } from './files'
import { GfxHost } from './gfx'
import { HeldPorts } from './heldPorts'
import { InputHost } from './input'
import { kindOf } from './kinds'
import { Live2dHost } from './live2d'
import { MediaPipeHost } from './mediapipe'
import { MemoryHost } from './memory'
import { MidiHost } from './midi'
import { OutputsHost } from './outputs'
import { PageItself } from './page'
import { PicturesHost } from './pictures'
import { RecordersHost } from './recorders'
import { ScreenHost } from './screen'
import { ScriptsHost } from './scripts'
import { SerialHost } from './serial'
import { ShareHost } from './share'
import { SocketsHost } from './sockets'
import { SpeechHost } from './speech'
import { StoreHost } from './store'
import { ThreeHost } from './three'
import { VideoHost } from './video'

export class PageHost {
  readonly input = new InputHost()
  readonly memory: MemoryHost
  readonly store: StoreHost
  readonly codecs: CodecsHost
  readonly gfx = new GfxHost((source) => this.codecs.drawn(source as VideoFrame))
  readonly chat = new ChatHost()
  readonly connections = new ConnectionsHost(this.chat)
  readonly agents = new AgentsHost(this.connections)
  readonly bluetooth: BluetoothHost
  readonly midi = new MidiHost()
  readonly deck: DeckHost
  readonly ffmpeg: FfmpegHost
  readonly heldPorts = new HeldPorts()
  readonly serial: SerialHost
  readonly sockets: SocketsHost
  readonly fetch = new FetchHost()
  readonly files = new FilesHost()
  readonly fileAccess = new FileAccessHost()
  readonly emulators = new EmulatorsHost()
  readonly live2d = new Live2dHost()
  readonly recorders = new RecordersHost()
  readonly screen = new ScreenHost()
  readonly scripts = new ScriptsHost()
  readonly share = new ShareHost()
  readonly pictures = new PicturesHost()
  readonly video = new VideoHost()
  readonly cv = new CvHost()
  readonly mediapipe = new MediaPipeHost()
  readonly ai = new AiHost()
  readonly audio = new AudioHost()
  readonly capture = new CaptureHost()
  readonly speech = new SpeechHost()
  readonly outputs = new OutputsHost()
  readonly page = new PageItself()
  /** For what crosses between page nodes and the core's (the engine's own, not a call's). */
  readonly canvases = new CanvasTextures()
  readonly three = new ThreeHost(this.canvases)
  readonly kindOf = (v: unknown): string => this.three.objects.handleOf(v) ?? kindOf(v)

  /**
   * `flowInApp`: the app's id for a flow of the core's (null: the app has none). `arrived`: something
   * came between frames that the core should have now.
   */
  constructor(flowInApp: (flow: string) => string | null, arrived: () => void = () => {}) {
    this.bluetooth = new BluetoothHost(arrived)
    this.codecs = new CodecsHost(arrived)
    this.deck = new DeckHost(arrived)
    this.ffmpeg = new FfmpegHost(arrived)
    this.sockets = new SocketsHost(arrived)
    this.serial = new SerialHost(arrived, this.heldPorts)
    this.memory = new MemoryHost(flowInApp)
    this.store = new StoreHost(flowInApp)
  }

  /** A frame begins. */
  frame(): void {
    this.input.frame()
    this.canvases.frame()
  }

  /** Stop: every listener goes (the core's nodes have let go of what they held by now). */
  stop(): void {
    this.input.stop()
    this.gfx.stop()
    this.codecs.stop()
    this.audio.stop()
    this.canvases.stop()
    this.three.stop()
  }
}
