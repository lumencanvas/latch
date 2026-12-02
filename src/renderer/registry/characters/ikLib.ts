/**
 * `@hackbuild/ik` for the character nodes (Look At, Reach), loaded once with the first of them: its
 * wasm core is inlined, so `load()` needs nothing served. Null until it has arrived.
 */
export interface IkLib {
  solveTwoBone: typeof import('@hackbuild/ik/three').solveTwoBone
  lookAtChain: typeof import('@hackbuild/ik/three').lookAtChain
  limits: typeof import('@hackbuild/ik').DEFAULT_LOOK_LIMITS
}

let loading: Promise<IkLib> | null = null
let lib: IkLib | null = null

export function loadIk(): Promise<IkLib> {
  if (!loading) {
    const p = (async () => {
      const [core, three] = await Promise.all([import('@hackbuild/ik'), import('@hackbuild/ik/three')])
      await core.load()
      return (lib = { solveTwoBone: three.solveTwoBone, lookAtChain: three.lookAtChain, limits: core.DEFAULT_LOOK_LIMITS })
    })()
    loading = p
    p.catch(() => {
      if (loading === p) loading = null
    })
  }
  return loading
}

/** The library if it has loaded; starts loading it otherwise. */
export function ik(): IkLib | null {
  if (!lib) void loadIk()
  return lib
}
