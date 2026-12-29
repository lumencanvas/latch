<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { Bot } from '@lucide/vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'
import { setAgentConsentResolver } from '@/services/agentTools'
import type { ConsentDecision, ConsentRequest, ToolTier } from '@/services/agentTools/types'

/**
 * Asks the person before an AI agent does something that needs their say: changing the flow
 * (in "Ask before changes" mode), playing it, reading the output image, importing JSON.
 * Registers itself as the agent consent resolver; with it unmounted every request is denied.
 * Requests queue and are shown one at a time. Escape denies.
 */
interface Pending { req: ConsentRequest; resolve: (d: ConsentDecision) => void }
const queue = ref<Pending[]>([])
const current = computed(() => queue.value[0]?.req ?? null)

const WHAT: Record<ToolTier, string> = {
  read: 'read the flow',
  'sensitive-read': 'see what Main Output shows (it may include your camera or screen) or list your saved connections',
  edit: 'change the open flow: add, wire and remove nodes and set controls. Each change can be undone',
  run: 'play, pause or stop the flow. Playing runs every node in it, including camera, microphone, network and hardware nodes',
  consequential: 'open flow JSON it supplies as new tabs',
}

const VIA: Record<ConsentRequest['transport'], string> = {
  webmcp: 'An AI agent',
  relay: 'A desktop AI agent',
  node: 'The Agent node in this flow',
  test: 'A test',
}

function decide(d: ConsentDecision) {
  const p = queue.value.shift()
  if (!p) return
  p.resolve(d)
  // "For this session" also answers the same kind of request already waiting behind it.
  if (d === 'session') {
    // Only the same asker's: an Agent node's "for this run" must not answer an outside agent, or the reverse.
    const covered = queue.value.filter((q) => q.req.scope === 'session' && q.req.tier === p.req.tier
      && q.req.transport === p.req.transport && q.req.owner === p.req.owner)
    queue.value = queue.value.filter((q) => !covered.includes(q))
    for (const q of covered) q.resolve('session')
  }
}

onMounted(() => {
  setAgentConsentResolver((req) => new Promise<ConsentDecision>((resolve) => {
    // Waiting requests beyond a handful are denied: an agent spamming prompts must not pile up dialogs.
    if (queue.value.length >= 5 || req.signal?.aborted) { resolve('deny'); return }
    const entry: Pending = { req, resolve }
    queue.value.push(entry)
    // The agent gave up on the call (timeout, cancel): withdraw the prompt.
    req.signal?.addEventListener('abort', () => {
      const i = queue.value.indexOf(entry)
      if (i >= 0) { queue.value.splice(i, 1); resolve('deny') }
    }, { once: true })
  }))
})

onUnmounted(() => {
  for (const p of queue.value) p.resolve('deny')
  queue.value = []
  setAgentConsentResolver(null)
})
</script>

<template>
  <DialogFrame
    :open="current !== null"
    title="Allow the AI agent?"
    :icon="Bot"
    :layer="1"
    role="alertdialog"
    aria-describedby="agent-consent-desc"
    persistent
    small
    @close="decide('deny')"
  >
    <template v-if="current">
      <p
        id="agent-consent-desc"
        class="lead"
      >
        {{ VIA[current.transport] }} wants to <strong>{{ current.title.toLowerCase() }}</strong>.
        This lets it {{ WHAT[current.tier] }}.
      </p>
      <code class="args">{{ current.args }}</code>
      <p
        v-if="current.scope === 'session'"
        class="hint"
      >
        <template v-if="current.transport === 'node'">
          “For this run” covers this kind of action until the agent's goal is done or the flow stops.
        </template>
        <template v-else>
          “For this session” covers this kind of action until you turn agent access off or close the tab.
        </template>
      </p>
      <p
        v-if="queue.length > 1"
        class="hint"
      >
        {{ queue.length - 1 }} more request{{ queue.length === 2 ? '' : 's' }} waiting.
      </p>
    </template>

    <template
      v-if="current"
      #actions
    >
      <button
        class="btn btn-ghost"
        @click="decide('deny')"
      >
        Deny
      </button>
      <button
        class="btn"
        :class="current.scope === 'session' ? 'btn-secondary' : 'btn-primary'"
        data-autofocus
        @click="decide('once')"
      >
        Allow once
      </button>
      <button
        v-if="current.scope === 'session'"
        class="btn btn-primary"
        @click="decide('session')"
      >
        {{ current.transport === 'node' ? 'Allow for this run' : 'Allow for this session' }}
      </button>
    </template>
  </DialogFrame>
</template>

<style scoped>
.lead { margin: 0 0 var(--space-3) 0; }

.args {
  display: block;
  margin: 0 0 var(--space-3) 0;
  padding: var(--space-2);
  max-height: 140px;
  overflow: auto;
  border: 1px solid var(--color-neutral-300);
  background: var(--color-neutral-50);
  font-size: 11px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--color-neutral-700);
}

.hint {
  margin: 0 0 var(--space-2) 0;
  color: var(--color-neutral-600);
}
</style>
