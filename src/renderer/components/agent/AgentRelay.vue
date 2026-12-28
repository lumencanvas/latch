<script setup lang="ts">
/** Desktop agents (Claude Code, Claude Desktop, Cursor): let them in through the local relay, and how to set it up. */
import { computed, ref } from 'vue'
import { Check, Copy } from '@lucide/vue'
import { relayCommand } from '@/services/agentTools'
import { useAgentStore } from '@/stores/agent'
import { useUIStore } from '@/stores/ui'

const agent = useAgentStore()
const ui = useUIStore()
const command = computed(() => relayCommand())
const copied = ref(false)

async function copyCommand() {
  try {
    await navigator.clipboard.writeText(command.value)
    copied.value = true
    setTimeout(() => { copied.value = false }, 1500)
  } catch {
    ui.notify('Could not copy: select the command and copy it by hand.', 'warning')
  }
}
</script>

<template>
  <div>
    <label class="agent-switch">
      <input
        type="checkbox"
        role="switch"
        :checked="agent.relay"
        @change="agent.setRelay(($event.target as HTMLInputElement).checked)"
      >
      <span
        class="agent-switch-track"
        aria-hidden="true"
      ><span class="agent-switch-thumb" /></span>
      <span class="agent-switch-text">Let Claude Code, Claude Desktop and Cursor connect</span>
    </label>
    <div
      v-if="agent.relay"
      class="agent-relay-help"
    >
      <p>Add the relay to your agent once (needs Node.js), then restart the agent:</p>
      <div class="agent-cmd">
        <span
          class="agent-cmd-prompt"
          aria-hidden="true"
        >$</span>
        <code>{{ command }}</code>
        <button
          class="agent-icon-btn"
          :class="{ copied }"
          :aria-label="copied ? 'Copied' : 'Copy command'"
          :title="copied ? 'Copied' : 'Copy command'"
          @click="copyCommand"
        >
          <Check v-if="copied" />
          <Copy v-else />
        </button>
      </div>
      <p class="agent-note">
        The relay accepts only this site and listens only on this computer. Chrome may ask to allow local network access.
      </p>
      <p
        v-if="agent.relayStatus === 'error'"
        class="agent-error"
      >
        Relay widget failed: {{ agent.relayError }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.agent-switch {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  cursor: pointer;
  color: var(--color-neutral-800);
}

.agent-switch input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
}

.agent-switch-track {
  flex: none;
  position: relative;
  width: 30px;
  height: 16px;
  background: var(--color-neutral-300);
  border: 2px solid var(--color-neutral-800);
  transition: background var(--transition-fast);
}

.agent-switch-thumb {
  position: absolute;
  top: 1px;
  left: 1px;
  width: 10px;
  height: 10px;
  background: var(--color-neutral-800);
  transition: transform var(--transition-fast);
}

.agent-switch input:checked + .agent-switch-track { background: var(--color-primary-500); }
.agent-switch input:checked + .agent-switch-track .agent-switch-thumb {
  transform: translateX(14px);
  background: #fff;
}

.agent-switch input:focus-visible + .agent-switch-track {
  outline: 2px solid var(--color-protocol-ble);
  outline-offset: 2px;
}

.agent-relay-help { margin-top: var(--space-2); }

.agent-relay-help p { margin: 0 0 var(--space-2); }

.agent-cmd {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
  padding: var(--space-2);
  background: #16181a;
  border: 2px solid var(--color-neutral-800);
}

.agent-cmd-prompt {
  color: var(--color-primary-400);
  font-weight: var(--font-weight-bold);
}

.agent-cmd code {
  flex: 1;
  font-size: 11px;
  overflow-wrap: anywhere;
  color: #e6e6e6;
  user-select: all;
}

.agent-note { color: var(--color-neutral-500); }

.agent-error { color: var(--color-error); }

.agent-icon-btn {
  display: inline-flex;
  flex: none;
  align-items: center;
  padding: 3px;
  color: #e6e6e6;
  background: transparent;
  border: 1px solid #555;
  cursor: pointer;
}

.agent-icon-btn:hover { border-color: #e6e6e6; }
.agent-icon-btn.copied { color: var(--color-primary-400); border-color: var(--color-primary-400); }

.agent-icon-btn svg {
  width: 14px;
  height: 14px;
}

.agent-icon-btn:focus-visible {
  outline: 2px solid var(--color-protocol-ble);
  outline-offset: 2px;
}
</style>
