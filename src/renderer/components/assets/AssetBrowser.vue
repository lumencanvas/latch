<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { Search, Upload, Image, Video, Music, Layers, FileBox, Sparkles, Plus } from '@lucide/vue'
import { SAMPLES, formatBytes, type Sample } from '@/services/assets/samples'
import { useAssetsStore, type AssetFilter } from '@/stores/assets'
import { useFlowsStore } from '@/stores/flows'
import { nodeUses, usesText } from '@/utils/nodeUses'
import ConfirmDialog from '@/components/modals/ConfirmDialog.vue'
import AssetCard from './AssetCard.vue'
import type { Asset } from '@/services/database'

const assetsStore = useAssetsStore()
const flows = useFlowsStore()

const isDragging = ref(false)

const filterTabs: { id: AssetFilter; label: string; icon: typeof Layers }[] = [
  { id: 'all', label: 'All', icon: Layers },
  { id: 'image', label: 'Images', icon: Image },
  { id: 'video', label: 'Video', icon: Video },
  { id: 'audio', label: 'Audio', icon: Music },
  // Every file that isn't an image, video or sound: models, motions, MIDI, LUTs, ROMs…
  { id: 'rom', label: 'Files', icon: FileBox },
]

// Samples (S1): listed here, downloaded only when added (or when a node first uses one).
const notKept = computed(() => SAMPLES.filter((s) => !assetsStore.getAssetById(s.id)))
const adding = ref('')
async function addSample(s: Sample) {
  adding.value = s.id
  await assetsStore.addSample(s.id)
  adding.value = ''
}

// Load assets on mount
onMounted(() => {
  assetsStore.loadAssets()
})

function onDragOver(e: DragEvent) {
  e.preventDefault()
  isDragging.value = true
}

function onDragLeave(e: DragEvent) {
  e.preventDefault()
  isDragging.value = false
}

async function onDrop(e: DragEvent) {
  e.preventDefault()
  isDragging.value = false

  const files = e.dataTransfer?.files
  if (files && files.length > 0) {
    await assetsStore.uploadAssets(files)
  }
}

async function onFileSelect(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files && input.files.length > 0) {
    await assetsStore.uploadAssets(input.files)
    input.value = '' // Reset input
  }
}

const deleting = ref<Asset | null>(null)
const uses = computed(() => (deleting.value ? nodeUses(flows.flows.flatMap((f) => f.nodes), deleting.value.id) : 0))
async function confirmDelete() {
  const id = deleting.value?.id
  deleting.value = null
  if (id) await assetsStore.deleteAsset(id)
}

function onSelectAsset(id: string) {
  assetsStore.selectAsset(id)
}

function onAssetDragStart(_e: DragEvent, _asset: Asset) {
  // Already handled in AssetCard
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}
</script>

<template>
  <div class="asset-browser">
    <!-- Search -->
    <div class="search-wrapper">
      <Search class="search-icon" />
      <input
        type="text"
        class="search-input"
        placeholder="Search assets..."
        :value="assetsStore.searchQuery"
        @input="assetsStore.setSearchQuery(($event.target as HTMLInputElement).value)"
      >
    </div>

    <!-- Filter tabs -->
    <div class="filter-tabs">
      <button
        v-for="tab in filterTabs"
        :key="tab.id"
        class="filter-tab"
        :class="{ active: assetsStore.filter === tab.id }"
        @click="assetsStore.setFilter(tab.id)"
      >
        <component
          :is="tab.icon"
          :size="14"
        />
        <span>{{ tab.label }}</span>
        <span class="count">{{ assetsStore.assetCounts[tab.id] }}</span>
      </button>
    </div>

    <!-- Drop zone / Upload -->
    <label
      class="drop-zone"
      :class="{ dragging: isDragging }"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <Upload :size="20" />
      <span>Drop files or click to upload</span>
      <input
        type="file"
        multiple
        accept="image/*,video/*,audio/*,.vrm,.glb,.gltf,.fbx,.obj,.usdz,.ply,.spz,.splat,.ksplat,.sog,.bvh,.vmd,.vrma,.cube,.mid,.midi,.sf2,.nes,.fds,.sfc,.smc,.swc,.fig,.n64,.z64,.v64,.gb,.sgb,.gbc,.gba,.md,.gen,.smd,.sms,.gg,.pce,.a26,.bin,.iso,.cue,.pbp,.chd,.zip"
        class="sr-only"
        @change="onFileSelect"
      >
    </label>

    <!-- Why an upload or a delete didn't happen (the store keeps the reason) -->
    <p
      v-if="assetsStore.error"
      class="browser-error"
      role="alert"
    >
      <span>{{ assetsStore.error }}</span>
      <button
        type="button"
        class="browser-error-close"
        aria-label="Dismiss"
        @click="assetsStore.clearError()"
      >
        ×
      </button>
    </p>

    <!-- Asset grid -->
    <div class="asset-list">
      <div
        v-if="assetsStore.loading"
        class="loading"
      >
        Loading assets...
      </div>

      <div
        v-else-if="assetsStore.filteredAssets.length === 0"
        class="empty"
      >
        <template v-if="assetsStore.searchQuery">
          No assets match "{{ assetsStore.searchQuery }}"
        </template>
        <template v-else>
          No assets yet. Upload some files!
        </template>
      </div>

      <div
        v-else
        class="asset-grid"
      >
        <AssetCard
          v-for="asset in assetsStore.filteredAssets"
          :key="asset.id"
          :asset="asset"
          @delete="deleting = asset"
          @select="onSelectAsset"
          @dragstart="onAssetDragStart"
        />
      </div>

      <section
        v-if="notKept.length && !assetsStore.searchQuery"
        class="samples"
        aria-label="Samples"
      >
        <h3 class="samples-title">
          <Sparkles :size="12" /> Samples
        </h3>
        <p class="samples-hint">
          Models, motions and sounds to try. Nothing downloads until you add one, or a node uses it.
        </p>
        <ul class="sample-list">
          <li
            v-for="s in notKept"
            :key="s.id"
            class="sample"
          >
            <div class="sample-info">
              <span class="sample-name">{{ s.name }}</span>
              <span class="sample-desc">{{ s.description }}</span>
              <span class="sample-meta">{{ formatBytes(s.bytes) }} · {{ s.licence }} · {{ s.credit }}</span>
            </div>
            <button
              type="button"
              class="sample-add"
              :disabled="adding === s.id"
              :aria-label="`Add ${s.name} to your library`"
              @click="addSample(s)"
            >
              <Plus :size="14" />
            </button>
          </li>
        </ul>
      </section>
    </div>

    <!-- Footer stats -->
    <div class="browser-footer">
      <span>{{ assetsStore.assets.length }} assets</span>
      <span>&middot;</span>
      <span>{{ formatSize(assetsStore.totalSize) }}</span>
    </div>

    <ConfirmDialog
      :open="!!deleting"
      :title="`Delete “${deleting?.name}”?`"
      @cancel="deleting = null"
      @confirm="confirmDelete"
    >
      {{ usesText(uses) }}
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.samples {
  margin-top: var(--space-3);
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-neutral-200);
}

.samples-title {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin: 0 0 var(--space-1);
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-500);
}

.samples-hint {
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.sample-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.sample {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-sm);
}

.sample-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sample-name {
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
}

.sample-desc,
.sample-meta {
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.sample-meta {
  color: var(--color-neutral-400);
}

.sample-add {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  border: 1px solid var(--color-neutral-300);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-0);
  color: var(--color-neutral-600);
  cursor: pointer;
}

.sample-add:hover:not(:disabled) {
  border-color: var(--color-primary-400);
  color: var(--color-primary-600);
}

.sample-add:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 2px;
}

.asset-browser {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.search-wrapper {
  position: relative;
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-neutral-100);
}

.search-icon {
  position: absolute;
  left: calc(var(--space-3) + var(--space-2));
  top: 50%;
  transform: translateY(-50%);
  width: 14px;
  height: 14px;
  color: var(--color-neutral-400);
  pointer-events: none;
}

.search-input {
  width: 100%;
  padding: var(--space-2) var(--space-3) var(--space-2) calc(var(--space-3) + 20px);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-50);
}

.search-input:focus {
  outline: none;
  border-color: var(--color-primary-400);
  background: var(--color-neutral-0);
}

/* Keyboard focus keeps a visible ring on top of the border/background shift the
   base `outline: none` would otherwise strip (WCAG 2.4.7). */
.search-input:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 2px;
}

.filter-tabs {
  display: flex;
  flex-wrap: wrap; /* five chips don't fit one row of a narrow sidebar */
  gap: 2px 4px;
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-neutral-100);
  background: var(--color-neutral-50);
}

.filter-tab {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  background: transparent;
  border: none;
  border-radius: var(--radius-xs);
  font-size: 11px;
  color: var(--color-neutral-600);
  white-space: nowrap;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.filter-tab:hover {
  background: var(--color-neutral-100);
}

.filter-tab.active {
  background: var(--color-primary-100);
  color: var(--color-primary-700);
}

.filter-tab .count {
  font-size: 10px;
  background: var(--color-neutral-200);
  padding: 0 4px;
  border-radius: 8px;
}

.filter-tab.active .count {
  background: var(--color-primary-200);
}

.drop-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  margin: var(--space-3);
  padding: var(--space-3);
  text-align: center;
  position: relative; /* for its hidden input */
  border: 2px dashed var(--color-neutral-300);
  border-radius: var(--radius-sm);
  background: var(--color-neutral-50);
  color: var(--color-neutral-500);
  font-size: var(--font-size-sm);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.drop-zone:hover,
.drop-zone.dragging {
  border-color: var(--color-primary-400);
  background: var(--color-primary-50);
  color: var(--color-primary-600);
}

.drop-zone:focus-within {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 2px;
}

.browser-error {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin: 0 var(--space-3) var(--space-2);
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--color-error-50);
  color: var(--color-error-600);
  font-size: var(--font-size-xs);
}

.browser-error span {
  flex: 1;
}

.browser-error-close {
  border: none;
  background: none;
  color: inherit;
  font-size: var(--font-size-sm);
  line-height: 1;
  cursor: pointer;
}

.asset-list {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-3);
}

.loading,
.empty {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-6);
  color: var(--color-neutral-400);
  font-size: var(--font-size-sm);
  text-align: center;
}

.asset-grid {
  display: grid;
  /* minmax(0, 1fr): grid items otherwise refuse to shrink below a long file name */
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-3);
}

.browser-footer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border-top: 1px solid var(--color-neutral-100);
  background: var(--color-neutral-50);
  font-size: 10px;
  color: var(--color-neutral-500);
}
</style>
