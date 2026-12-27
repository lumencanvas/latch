<script setup lang="ts">
/**
 * Phone Remote's button on the Control Panel's bar, and its dialog: turn it on, scan the code, say
 * which phones may play. It stays on when the dialog closes (stores/remote).
 */
import { computed, inject, ref, watch } from 'vue'
import { Check, Copy, Smartphone } from '@lucide/vue'
import { useDialogA11y } from '@/composables/useDialogA11y'
import { useRemoteStore } from '@/stores/remote'
import { qrCode } from '@/utils/qrCode'
import type { RemotePhone } from '@/services/remote/host'

const remote = useRemoteStore()
const execution = inject<{ start: () => unknown; stop: () => void }>('executionControls')

const dialogRef = ref<HTMLElement | null>(null)
const close = () => { remote.dialog = false }
const { onKeydown } = useDialogA11y({ isOpen: () => remote.dialog, container: dialogRef, onClose: close })

function turnOn(): void {
  void remote.start((on) => {
    if (on) void execution?.start()
    else execution?.stop()
  })
}

/** The code as one path, in squares, with the light border readers need. */
const BORDER = 4
const code = computed(() => {
  if (!remote.link) return null
  const rows = qrCode(remote.link)
  const path = rows.flatMap((row, y) => row.flatMap((dark, x) => (dark ? `M${x + BORDER} ${y + BORDER}h1v1h-1z` : []))).join('')
  return { path, size: rows.length + 2 * BORDER }
})
/** A phone can't open this computer's own "localhost". */
const isLocal = computed(() => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(remote.link))

const copied = ref(false)
async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(remote.link)
    copied.value = true
    setTimeout(() => { copied.value = false }, 2000)
  } catch {
    copied.value = false // not allowed: the link is there to select
  }
}
watch(() => remote.link, () => { copied.value = false })

const STATES: Record<RemotePhone['state'], string> = { asking: 'Asking', in: 'Playing', away: 'Away' }
</script>

<template>
  <button
    type="button"
    class="phone-btn"
    :class="{ on: remote.on }"
    aria-haspopup="dialog"
    :title="remote.on ? `Phone Remote is on: ${remote.joined.length} joined` : 'Play this panel from a phone'"
    @click="remote.dialog = true"
  >
    <Smartphone :size="16" />
    <span class="btn-text">Phone</span>
    <span
      v-if="remote.joined.length"
      class="count"
    >{{ remote.joined.length }}</span>
  </button>

  <Teleport to="body">
    <div
      v-if="remote.dialog"
      class="modal-overlay"
      @click.self="close"
      @keydown="onKeydown"
    >
      <div
        ref="dialogRef"
        class="modal-container"
        role="dialog"
        aria-modal="true"
        aria-labelledby="phone-remote-title"
      >
        <div class="modal-header">
          <Smartphone :size="18" />
          <h2
            id="phone-remote-title"
            class="modal-title"
          >
            Phone Remote
          </h2>
        </div>

        <div
          v-if="!remote.on"
          class="modal-body"
        >
          <p>
            Play this Control Panel from a phone or tablet. Scan a code with its camera and the panel opens in its
            browser: nothing to install, and it needn’t be on the same network.
          </p>
          <p class="what">
            You say yes to each phone. It sees the panel’s tiles, never the rest of your flow. What it does travels
            through relay.clasp.to, encrypted so that only this computer can read it.
          </p>
        </div>

        <div
          v-else
          class="modal-body"
        >
          <div class="join">
            <svg
              v-if="code"
              class="qr"
              :viewBox="`0 0 ${code.size} ${code.size}`"
              role="img"
              aria-label="QR code of the link below"
              shape-rendering="crispEdges"
            >
              <rect
                :width="code.size"
                :height="code.size"
                fill="#fff"
              />
              <path
                :d="code.path"
                fill="#000"
              />
            </svg>
            <div class="how">
              <p>Scan this with the phone’s camera, or open the link there. Only share it with people you’d let play.</p>
              <div class="link">
                <input
                  :value="remote.link"
                  readonly
                  aria-label="The remote’s link"
                  @focus="($event.target as HTMLInputElement).select()"
                >
                <button
                  type="button"
                  class="btn btn-ghost"
                  :aria-label="copied ? 'Copied' : 'Copy the link'"
                  @click="copy"
                >
                  <component
                    :is="copied ? Check : Copy"
                    :size="14"
                  />
                </button>
              </div>
              <p
                v-if="isLocal"
                class="problem"
              >
                This link only opens on this computer: LATCH is running from “localhost”.
              </p>
              <p
                class="what"
                role="status"
              >
                {{ remote.online ? 'Ready.' : 'Connecting to relay.clasp.to…' }}
              </p>
            </div>
          </div>

          <h3>Phones</h3>
          <p
            v-if="!remote.phones.length"
            class="what"
          >
            None yet. A phone that opens the link shows up here.
          </p>
          <ul
            v-else
            class="phones"
          >
            <li
              v-for="p in remote.phones"
              :key="p.id"
            >
              <span class="name">{{ p.name }}</span>
              <span
                class="code"
                title="The phone shows the same number"
              >{{ p.code }}</span>
              <span class="state">{{ STATES[p.state] }}</span>
              <button
                v-if="p.state === 'asking'"
                type="button"
                class="btn btn-primary"
                :aria-label="`Allow ${p.name}, ${p.code}`"
                @click="remote.allow(p.id)"
              >
                Allow
              </button>
              <button
                type="button"
                class="btn btn-ghost"
                :aria-label="`${p.state === 'asking' ? 'Don’t allow' : 'Remove'} ${p.name}, ${p.code}`"
                @click="remote.remove(p.id)"
              >
                {{ p.state === 'asking' ? 'No' : 'Remove' }}
              </button>
            </li>
          </ul>
          <label class="open">
            <input
              type="checkbox"
              :checked="remote.open"
              @change="remote.setOpen(($event.target as HTMLInputElement).checked)"
            >
            <span>
              Let phones in without asking
              <span class="what">For an audience: anyone with the link can play the panel.</span>
            </span>
          </label>
        </div>

        <div class="modal-actions">
          <button
            v-if="remote.on"
            type="button"
            class="btn btn-ghost"
            @click="remote.stop()"
          >
            Turn off
          </button>
          <button
            type="button"
            class="btn"
            :class="remote.on ? 'btn-primary' : 'btn-ghost'"
            @click="close"
          >
            {{ remote.on ? 'Done' : 'Cancel' }}
          </button>
          <button
            v-if="!remote.on"
            type="button"
            class="btn btn-primary"
            data-autofocus
            @click="turnOn"
          >
            Turn on
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.phone-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  font-family: var(--font-mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  white-space: nowrap;
  border: 1px solid #333;
  background: #1a1a1a;
  color: #888;
  cursor: pointer;
}

.phone-btn:hover {
  background: #222;
  color: #aaa;
  border-color: #444;
}

.phone-btn.on {
  border-color: #22c55e;
  color: #22c55e;
}

.count {
  min-width: 16px;
  padding: 0 4px;
  background: #22c55e;
  color: #000;
  font-weight: 700;
  text-align: center;
}

@media (max-width: 520px) {
  .phone-btn {
    padding: 6px 8px;
  }
}

.modal-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
  background: rgba(0, 0, 0, 0.5);
  z-index: 9999;
}

.modal-container {
  width: 100%;
  max-width: 560px;
  max-height: calc(100vh - 2 * var(--space-4));
  display: flex;
  flex-direction: column;
  background: var(--color-neutral-0);
  border: 2px solid var(--color-neutral-800);
  box-shadow: 6px 6px 0 0 var(--color-neutral-800);
  font-family: var(--font-mono);
  color: var(--color-neutral-800);
}

.modal-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-bottom: 2px solid var(--color-neutral-800);
  background: var(--color-neutral-50);
}

.modal-title {
  margin: 0;
  font-size: 14px;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
}

.modal-body {
  overflow-y: auto;
  padding: var(--space-4);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.modal-body p {
  margin: 0 0 var(--space-2);
}

.modal-body h3 {
  margin: var(--space-4) 0 var(--space-2);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
}

.what {
  color: var(--color-neutral-600);
}

.problem {
  color: var(--color-error);
}

.join {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
}

.qr {
  flex: none;
  width: 220px;
  height: 220px;
  border: 1px solid var(--color-neutral-300);
}

.how {
  flex: 1 1 200px;
  min-width: 0;
}

.link {
  display: flex;
  gap: var(--space-1);
  margin-bottom: var(--space-2);
}

.link input {
  flex: 1 1 auto;
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--color-neutral-300);
  background: var(--color-neutral-50);
  color: inherit;
  font: inherit;
}

.phones {
  margin: 0;
  padding: 0;
  list-style: none;
  border-top: 1px solid var(--color-neutral-300);
}

.phones li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--color-neutral-300);
}

.phones .name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.phones .code {
  font-weight: var(--font-weight-bold);
  letter-spacing: 0.1em;
}

.phones .state {
  color: var(--color-neutral-600);
}

.open {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin-top: var(--space-3);
  cursor: pointer;
}

.open input {
  flex: none;
  margin: 2px 0 0;
}

.open .what {
  display: block;
}

.modal-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-top: 2px solid var(--color-neutral-800);
}
</style>
