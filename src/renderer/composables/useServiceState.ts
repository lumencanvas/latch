import { onScopeDispose, shallowRef, type ShallowRef } from 'vue'

/**
 * What `read` gives, read again each time the service says it changed. The services keep plain
 * objects and call their listeners; `read` must give a new value when something in it changed.
 */
export function useServiceState<T>(service: { subscribe(changed: () => void): () => void }, read: () => T): Readonly<ShallowRef<T>> {
  const state = shallowRef(read())
  onScopeDispose(service.subscribe(() => { state.value = read() }))
  return state
}
