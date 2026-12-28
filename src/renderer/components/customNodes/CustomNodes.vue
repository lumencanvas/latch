<script setup lang="ts">
/**
 * The custom nodes there are, and how to get more. The desktop app has a folder for them, read as its
 * files are saved. The browser app keeps the ones added here, each once someone has looked at it.
 */
import { computed, ref, shallowRef, watch } from 'vue'
import { ExternalLink, FolderOpen, FolderSync, Plus, Puzzle, Trash2 } from '@lucide/vue'
import ConfirmDialog from '@/components/modals/ConfirmDialog.vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'
import { getCustomNodeLoader } from '@/services/customNodes'
import { linkedFolders, pickFolder } from '@/services/customNodes/linkedFolders'
import { readPackages, type NodePackage, type PickedFile } from '@/services/customNodes/packages'
import { useFlowsStore } from '@/stores/flows'
import { categoryMeta, useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { getCategoryIcon } from '@/utils/categoryIcons'
import { fromFolder } from '@/utils/pickedFiles'
import { plural } from '@/utils/plural'
import AddNodes from './AddNodes.vue'
import ReviewNode from './ReviewNode.vue'

const ui = useUIStore()
const flows = useFlowsStore()
const nodes = useNodesStore()
const loader = getCustomNodeLoader()
const folder = window.electronAPI?.customNodes

const list = computed(() => [...loader.nodes.values()].sort((a, b) => (a.definition?.name ?? a.name).localeCompare(b.definition?.name ?? b.name)))
const path = ref('')
const problems = ref<string[]>([])
watch(() => ui.customNodesOpen, async (open) => {
  problems.value = []
  if (open && folder) path.value = await folder.getPath()
}, { immediate: true })

async function openFolder(): Promise<void> {
  const wrong = await folder?.openFolder()
  problems.value = wrong ? [`The folder can't be opened: ${wrong}`] : []
}

/** Looked at one after another, when several were picked. */
const toReview = shallowRef<NodePackage[]>([])
const reviewing = computed(() => toReview.value[0] ?? null)
const replaces = computed(() => reviewing.value && nodes.getDefinition(reviewing.value.checked.id)?.name)
/** The folder that was picked to be linked, if they come from one. */
const root = shallowRef<FileSystemDirectoryHandle | undefined>()
const busy = ref(false)
const failed = ref('')

async function review(files: PickedFile[], linked?: FileSystemDirectoryHandle): Promise<void> {
  const found = await readPackages(files)
  root.value = linked
  problems.value = found.problems
  toReview.value = found.packages
}
async function link(): Promise<void> {
  try {
    const picked = await pickFolder()
    // (What's in a zip can't be saved over.)
    if (picked) await review((await fromFolder(picked)).filter((f) => !f.path.toLowerCase().endsWith('.zip')), picked)
  } catch (error) {
    problems.value = [`The folder can't be read: ${error instanceof Error ? error.message : String(error)}`]
  }
}
function next(): void {
  failed.value = ''
  toReview.value = toReview.value.slice(1)
}
async function add(): Promise<void> {
  if (!reviewing.value) return
  busy.value = true
  try {
    await loader.add(reviewing.value, root.value)
    next()
  } catch (error) {
    failed.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

function use(id: string): void {
  ui.customNodesOpen = false
  ui.requestNodeAdd(id)
}

const removing = ref<{ id: string; name: string } | null>(null)
const uses = computed(() => flows.flows.flatMap((f) => f.nodes).filter((n) => n.data?.nodeType === removing.value?.id).length)
async function remove(): Promise<void> {
  const node = removing.value
  removing.value = null
  if (node) await loader.remove(node.id)
}
</script>

<template>
  <DialogFrame
    :open="ui.customNodesOpen"
    title="Custom nodes"
    :icon="Puzzle"
    :width="560"
    close-label="Close custom nodes"
    small
    @close="ui.customNodesOpen = false"
  >
    <p v-if="folder">
      Each folder in <code>{{ path }}</code> is a node. LATCH reads it again whenever you save.
    </p>
    <p v-else>
      Nodes you wrote, or someone gave you. They're kept in this browser.
    </p>

    <button
      v-if="folder"
      type="button"
      class="btn btn-secondary btn-sm"
      @click="openFolder"
    >
      <FolderOpen :size="14" /> Open the folder
    </button>
    <AddNodes
      v-else
      @picked="review($event)"
      @link="link"
    />
    <p
      v-for="problem in problems"
      :key="problem"
      class="problem"
      role="alert"
    >
      {{ problem }}
    </p>

    <ul
      v-if="list.length"
      class="list"
    >
      <li
        v-for="{ name, definition, error } in list"
        :key="name"
      >
        <component
          :is="definition ? getCategoryIcon(definition.category) : Puzzle"
          :size="16"
          :style="{ color: definition && categoryMeta[definition.category]?.color }"
        />
        <div class="about">
          <strong>{{ definition?.name ?? name }}</strong>
          <span
            v-if="definition"
            class="version"
          >{{ definition.version }}</span>
          <div v-if="definition?.description">
            {{ definition.description }}
          </div>
          <div
            v-if="linkedFolders.links.get(name)"
            class="linked"
          >
            <FolderSync :size="12" />
            <template v-if="linkedFolders.links.get(name)?.waiting">
              Your browser asks before LATCH can read its folder again.
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                @click="linkedFolders.wake(name)"
              >
                Read it again
              </button>
            </template>
            <template v-else>
              Read again whenever you save it
            </template>
          </div>
          <div
            v-if="error"
            class="problem"
          >
            {{ definition ? "Its last change didn't load" : "It didn't load" }}: {{ error }}
          </div>
        </div>
        <button
          v-if="definition"
          type="button"
          class="btn btn-ghost btn-sm btn-icon"
          :aria-label="`Add ${definition.name} to the flow`"
          title="Add to the flow"
          @click="use(definition.id)"
        >
          <Plus :size="14" />
        </button>
        <button
          v-if="!folder"
          type="button"
          class="btn btn-ghost btn-sm btn-icon"
          :aria-label="`Delete ${definition?.name ?? name}`"
          title="Delete"
          @click="removing = { id: name, name: definition?.name ?? name }"
        >
          <Trash2 :size="14" />
        </button>
      </li>
    </ul>

    <a
      class="guide"
      href="https://latch.design/docs/guide/custom-nodes"
      target="_blank"
      rel="noopener noreferrer"
    >
      <ExternalLink :size="14" /> How to write one
    </a>
  </DialogFrame>

  <ReviewNode
    :node="reviewing"
    :replaces="replaces ?? undefined"
    :linked="root?.name"
    :busy="busy"
    :error="failed"
    @add="add"
    @cancel="next"
  />
  <ConfirmDialog
    :open="removing !== null"
    :title="`Delete ${removing?.name}?`"
    :layer="1"
    @confirm="remove"
    @cancel="removing = null"
  >
    <p v-if="uses">
      {{ plural(uses, 'node') }} in your flows {{ uses === 1 ? 'is' : 'are' }} one. {{ uses === 1 ? 'It keeps its place, wires and settings, and works' : 'They keep their places, wires and settings, and work' }}
      again once you add it back.
    </p>
    <p v-else>
      No flow uses it. To have it again, add its files again.
    </p>
  </ConfirmDialog>
</template>

<style scoped>
.list {
  margin: var(--space-4) 0 0;
  padding: 0;
  list-style: none;
}

.list li {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-2) 0;
  border-top: 1px solid var(--color-neutral-200);
}

.about {
  flex: 1;
  min-width: 0;
}

.version {
  margin-left: 1ch;
  color: var(--color-neutral-500);
}

.linked {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  color: var(--color-neutral-500);
}

.problem {
  color: var(--color-error);
}

.guide {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  margin-top: var(--space-4);
  color: var(--color-primary-600);
}

code {
  word-break: break-all;
}
</style>
