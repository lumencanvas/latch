import { afterEach, describe, expect, it } from 'vitest'
import { FetchHost } from '@/engine/hybrid/host/fetch'
import { __resetFoldersForTest, addFolder } from '@/services/files/pickedFolders'

const file = (path: string, text: string) => Object.assign(new File([text], path.split('/').pop()!), { webkitRelativePath: path })
afterEach(__resetFoldersForTest)

describe("a picked folder's files, for the Rust nodes", () => {
  it('answers a file as a request for it would be', async () => {
    const { source } = addFolder([file('Kit/samples/c4.wav', 'abc')])
    const host = new FetchHost()
    const ticket = host.sendFolderFile(source, 'samples/c4.wav')
    await expect.poll(() => host.take(ticket)).toMatchObject({ status: 200, body: new Uint8Array([97, 98, 99]) })
  })

  it('has no ticket for a file or folder that is not there', () => {
    const { source } = addFolder([file('Kit/kit.sfz', '')])
    const host = new FetchHost()
    expect(host.sendFolderFile(source, 'gone.wav')).toBe(0)
    expect(host.sendFolderFile('folder:9', 'kit.sfz')).toBe(0)
  })
})
