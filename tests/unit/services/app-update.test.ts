/**
 * A tab open across a deploy can't load the parts of the app it hasn't loaded yet: the new build
 * replaced them. It used to fail quietly (a dialog that doesn't open, a node that errors). It now
 * says LATCH was updated, only when the server really serves a newer build.
 */
import { describe, it, expect, vi } from 'vitest'
import { entryScriptOf, newerBuildServed, onAppChunkFailure } from '@/services/appUpdate'

const BASE = 'https://latch.design/'
const page = (entry: string) =>
  `<!doctype html><html><head><script src="/coi-serviceworker.min.js"></script>` +
  `<script type="module" crossorigin src="${entry}"></script></head><body><div id="app"></div></body></html>`

function docRunning(entry: string): Document {
  const doc = document.implementation.createHTMLDocument('LATCH')
  doc.head.innerHTML = `<script src="/coi-serviceworker.min.js"></script><script type="module" crossorigin src="${entry}"></script>`
  Object.defineProperty(doc, 'baseURI', { value: BASE })
  return doc
}

const serving = (html: string) => vi.fn(async () => new Response(html, { status: 200 })) as unknown as typeof fetch

describe('entryScriptOf', () => {
  it('finds the module entry, not the service worker script before it', () => {
    expect(entryScriptOf(page('/assets/index-SC3LbVTr.js'), BASE)).toBe('https://latch.design/assets/index-SC3LbVTr.js')
    expect(entryScriptOf('<script src="/a.js"></script>', BASE)).toBeNull()
  })
})

describe('newerBuildServed', () => {
  it('is true when the server serves another entry, false for the same one', async () => {
    const doc = docRunning('/assets/index-OLD.js')
    expect(await newerBuildServed(doc, serving(page('/assets/index-NEW.js')))).toBe(true)
    expect(await newerBuildServed(doc, serving(page('/assets/index-OLD.js')))).toBe(false)
  })

  it("can't tell offline, and asks for the page without the cache", async () => {
    const doc = docRunning('/assets/index-OLD.js')
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch
    expect(await newerBuildServed(doc, offline)).toBeNull()
    const fetchPage = serving(page('/assets/index-NEW.js'))
    await newerBuildServed(doc, fetchPage)
    expect(fetchPage).toHaveBeenCalledWith('https://latch.design/', { cache: 'no-store' })
  })
})

describe('onAppChunkFailure', () => {
  const fail = (target: EventTarget) => target.dispatchEvent(new Event('vite:preloadError', { cancelable: true }))
  const settle = () => new Promise((r) => setTimeout(r, 0))

  it('says "updated" once, for failures that come together and later ones', async () => {
    const target = new EventTarget() as unknown as Window
    const told = vi.fn()
    const check = vi.fn(async () => true)
    onAppChunkFailure(told, check, target)
    fail(target); fail(target); fail(target)
    await settle()
    fail(target)
    await settle()
    expect(check).toHaveBeenCalledTimes(1)
    expect(told.mock.calls).toEqual([['updated']])
  })

  it('a failure with no new build is "not loaded", and an update after it is still told', async () => {
    const target = new EventTarget() as unknown as Window
    const told = vi.fn()
    let newer: boolean | null = null // offline
    onAppChunkFailure(told, async () => newer, target)
    fail(target)
    await settle()
    fail(target) // still offline: not told again
    await settle()
    newer = true // the next failure comes after a deploy
    fail(target)
    await settle()
    expect(told.mock.calls).toEqual([['not-loaded'], ['updated']])
  })

  it("doesn't stop the failure reaching the code that loaded the part", () => {
    const target = new EventTarget() as unknown as Window
    onAppChunkFailure(() => {}, async () => true, target)
    const event = new Event('vite:preloadError', { cancelable: true })
    target.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })

  it('stops listening', async () => {
    const target = new EventTarget() as unknown as Window
    const told = vi.fn()
    const stop = onAppChunkFailure(told, async () => true, target)
    stop()
    fail(target)
    await settle()
    expect(told).not.toHaveBeenCalled()
  })
})
