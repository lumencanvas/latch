/**
 * The settings of the connection picked in the connection manager, or of a new one, while they're
 * edited: a copy, saved when asked and tried as it is.
 */
import { computed, reactive, ref, watch } from 'vue'
import { nanoid } from 'nanoid'
import type { BaseConnectionConfig } from '@/services/connections/types'
import { useConnectionsStore } from '@/stores/connections'

type Values = Record<string, unknown>
export type ConnectionForm = ReturnType<typeof useConnectionForm>

export function useConnectionForm() {
  const store = useConnectionsStore()

  const type = computed(() => {
    const protocol = store.selectedProtocol ?? store.selectedConnection?.protocol
    return protocol ? store.getType(protocol) : undefined
  })
  const isNew = computed(() => store.isCreating)

  const id = ref('')
  const values = ref<Values>({})
  const saved = ref('')
  const changed = computed(() => !!type.value && JSON.stringify(values.value) !== saved.value)
  const name = computed(() => String(values.value.name ?? '').trim() || type.value?.name || '')

  const testing = ref(false)
  /** What came of the last save or test. */
  const said = ref<{ ok: boolean; text: string } | null>(null)
  let tests = 0
  function forget(): void {
    tests++ // an answer still to come isn't about this
    testing.value = false
    said.value = null
  }

  function load(): void {
    forget()
    id.value = store.selectedConnection?.id ?? nanoid(8)
    values.value = store.selectedConnection ? { ...store.selectedConnection } : fresh()
    saved.value = JSON.stringify(values.value)
  }
  function fresh(): Values {
    const def = type.value
    return {
      name: def?.name,
      autoReconnect: true,
      reconnectDelay: 5000,
      maxReconnectAttempts: 0,
      ...Object.fromEntries((def?.configControls ?? []).map((c) => [c.id, c.default])),
      ...def?.defaultConfig,
      // Making a connection reaches for no network, and asks for no permission, until it's told to.
      autoConnect: false,
    }
  }
  watch(() => [store.selectedConnectionId, store.isCreating, store.selectedProtocol], () => {
    if (store.selectedConnectionId !== id.value) load() // not for the new one just saved, which this is
  }, { immediate: true })

  function set(next: Values): void {
    forget()
    values.value = next
  }

  const settings = () => ({ ...values.value, id: id.value, name: name.value, protocol: type.value!.id }) as BaseConnectionConfig

  function save(): void {
    if (!type.value) return
    const wasNew = isNew.value
    if (wasNew) store.addConnection(settings())
    else store.updateConnection(id.value, settings())
    load() // as it's kept: with its passwords hidden again
    said.value = { ok: true, text: wasNew ? 'Created' : 'Saved' }
  }

  async function test(): Promise<void> {
    forget()
    const mine = tests
    testing.value = true
    let answer = { ok: true, text: 'Connected' }
    try {
      // One that's up as it is needs no second beside it, which some servers would drop it for.
      const isUp = !changed.value && store.getStatus(id.value)?.status === 'connected'
      if (!isUp) await store.test(settings())
    } catch (e) {
      answer = { ok: false, text: e instanceof Error ? e.message : String(e) }
    }
    if (mine !== tests) return
    testing.value = false
    said.value = answer
  }

  return reactive({ id, type, isNew, values, name, changed, testing, said, set, save, test })
}
