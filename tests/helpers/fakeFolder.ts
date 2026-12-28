/** A folder on the computer as the File System Access API hands one over: what's in it, and whether it may be read. */
export class FakeFolder {
  /** By path, with the time each was saved. */
  readonly files = new Map<string, { text: string; saved: number }>()
  permission: PermissionState = 'granted'
  /** How many times someone was asked. */
  asked = 0
  private clock = 1

  constructor(readonly name: string, files: Record<string, string>) {
    for (const [path, text] of Object.entries(files)) this.write(path, text)
  }

  write(path: string, text: string): void {
    this.files.set(path, { text, saved: this.clock++ })
  }

  get handle(): FileSystemDirectoryHandle {
    return this.at(this.name, '')
  }

  private at(name: string, under: string): FileSystemDirectoryHandle {
    const { files } = this
    const inside = () => new Set([...files.keys()].filter((p) => p.startsWith(under)).map((p) => p.slice(under.length).split('/')[0]))
    const read = <T>(what: () => T): T => {
      if (this.permission !== 'granted') throw new DOMException('not let', 'NotAllowedError')
      return what()
    }
    const file = (child: string) => {
      const f = files.get(under + child)
      if (!f) throw new DOMException('not there', 'NotFoundError')
      return { kind: 'file', name: child, getFile: async () => read(() => new File([f.text], child, { lastModified: f.saved })) }
    }
    const folder = (child: string) => {
      if (![...files.keys()].some((p) => p.startsWith(`${under}${child}/`))) throw new DOMException('not there', 'NotFoundError')
      return this.at(child, `${under}${child}/`)
    }
    return {
      kind: 'directory',
      name,
      queryPermission: async () => this.permission,
      requestPermission: async () => { this.asked++; return (this.permission = 'granted') },
      getFileHandle: async (child: string) => read(() => file(child)),
      getDirectoryHandle: async (child: string) => read(() => folder(child)),
      entries: async function* () {
        for (const child of read(inside)) yield [child, files.has(under + child) ? file(child) : folder(child)]
      },
    } as unknown as FileSystemDirectoryHandle
  }
}
