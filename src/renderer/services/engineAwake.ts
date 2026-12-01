/**
 * Keep the engine running while the page is hidden (E10), for services whose node files can't
 * import the engine eagerly (node files load first). Resolves to the release.
 */
let hold: Promise<(reason: string) => () => void> | null = null

export async function holdEngineAwake(reason: string): Promise<() => void> {
  hold ??= import('@/engine/ExecutionEngine').then((m) => {
    const e = m.getExecutionEngine()
    return (r: string) => e.keepAwake(r)
  })
  return (await hold)(reason)
}
