<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { Image, X, FolderOpen, Sparkles } from '@lucide/vue'
import { useAssetsStore, type AssetFilter } from '@/stores/assets'
import type { Asset, AssetType } from '@/services/database'
import { formatBytes } from '@/utils/formatBytes'
import { sampleById, samplesFor, type Sample, type SampleKind } from '@/services/assets/samples'

const props = defineProps<{
  modelValue: string | null // Asset ID
  assetType?: AssetType | 'all' // Filter by type
  label?: string
  /** Also offer the samples of this kind (S1), downloaded only when picked. */
  samples?: SampleKind
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string | null]
}>()

const assetsStore = useAssetsStore()
const showPicker = ref(false)
const thumbnailUrl = ref<string | null>(null)

const filterType = computed<AssetFilter>(() => props.assetType ?? 'all')

const filteredAssets = computed(() => {
  if (filterType.value === 'all') {
    return assetsStore.assets
  }
  return assetsStore.assets.filter((a) => a.type === filterType.value)
})

const selectedAsset = computed(() => {
  if (!props.modelValue) return null
  const asset = assetsStore.getAssetById(props.modelValue)
  if (asset) return asset
  // A sample not kept in this browser yet still reads as itself.
  const sample = sampleById(props.modelValue)
  return sample ? { id: sample.id, name: sample.name } : null
})

/** The samples that fit, apart from those already in the library (listed above with the rest). */
const offeredSamples = computed<Sample[]>(() =>
  props.samples ? samplesFor(props.samples).filter((s) => !assetsStore.getAssetById(s.id)) : [],
)
const sampleError = ref('')

function selectSample(sample: Sample) {
  emit('update:modelValue', sample.id) // works at once (read from the site); kept for offline below
  showPicker.value = false
  sampleError.value = ''
  void assetsStore.addSample(sample.id).then((a) => {
    if (!a) sampleError.value = `Couldn't keep ${sample.name} in your library: ${assetsStore.error ?? ''}`
  })
}

// Load assets if not already loaded
onMounted(async () => {
  if (assetsStore.assets.length === 0) {
    await assetsStore.loadAssets()
  }
  await updateThumbnail()
})

watch(() => props.modelValue, updateThumbnail)

async function updateThumbnail() {
  if (props.modelValue) {
    thumbnailUrl.value = await assetsStore.getThumbnailUrl(props.modelValue)
  } else {
    thumbnailUrl.value = null
  }
}

function selectAsset(asset: Asset) {
  emit('update:modelValue', asset.id)
  showPicker.value = false
}

function clearSelection() {
  emit('update:modelValue', null)
}

function togglePicker() {
  showPicker.value = !showPicker.value
}
</script>

<template>
  <div class="asset-picker">
    <label
      v-if="label"
      class="picker-label"
    >
      {{ label }}
    </label>

    <!-- Selected asset preview. The opener is a real <button> (keyboard: Tab + Enter/Space for free);
         the clear control is a SIBLING button, not a descendant, to avoid nesting interactive elements. -->
    <div class="asset-preview">
      <button
        type="button"
        class="asset-open"
        :aria-label="selectedAsset ? `Asset: ${selectedAsset.name}. Activate to change.` : 'Select asset'"
        :aria-expanded="showPicker"
        aria-haspopup="true"
        @click="togglePicker"
      >
        <template v-if="selectedAsset">
          <img
            v-if="thumbnailUrl"
            :src="thumbnailUrl"
            :alt="selectedAsset.name"
            class="preview-image"
          >
          <div
            v-else
            class="preview-icon"
          >
            <Image :size="20" />
          </div>
          <span class="preview-name">{{ selectedAsset.name }}</span>
        </template>
        <span
          v-else
          class="preview-empty"
        >
          <FolderOpen :size="16" />
          <span>Select asset...</span>
        </span>
      </button>
      <button
        v-if="selectedAsset"
        class="clear-btn"
        title="Clear selection"
        aria-label="Clear asset selection"
        @click.stop="clearSelection"
      >
        <X :size="14" />
      </button>
    </div>

    <!-- Asset picker dropdown -->
    <div
      v-if="showPicker"
      class="picker-dropdown"
    >
      <div
        v-if="filteredAssets.length === 0 && offeredSamples.length === 0"
        class="picker-empty"
      >
        No {{ filterType === 'all' ? 'assets' : filterType + 's' }} available
      </div>

      <div
        v-if="filteredAssets.length"
        class="picker-list"
      >
        <button
          v-for="asset in filteredAssets"
          :key="asset.id"
          class="picker-item"
          :class="{ selected: asset.id === modelValue }"
          @click="selectAsset(asset)"
        >
          <div class="item-thumbnail">
            <Image :size="16" />
          </div>
          <div class="item-info">
            <span class="item-name">{{ asset.name }}</span>
            <span class="item-type">{{ asset.type }}</span>
          </div>
        </button>
      </div>

      <!-- Samples that fit: nothing downloads until one is picked -->
      <div
        v-if="offeredSamples.length"
        class="picker-list picker-samples"
        role="group"
        aria-label="Samples"
      >
        <div class="picker-group">
          Samples
        </div>
        <button
          v-for="sample in offeredSamples"
          :key="sample.id"
          class="picker-item"
          :class="{ selected: sample.id === modelValue }"
          :title="`${sample.description}\nLicence: ${sample.licence}\nCredit: ${sample.credit}`"
          @click="selectSample(sample)"
        >
          <div class="item-thumbnail">
            <Sparkles :size="16" />
          </div>
          <div class="item-info">
            <span class="item-name">{{ sample.name }}</span>
            <span class="item-type">{{ formatBytes(sample.bytes) }} · {{ sample.licence }}</span>
          </div>
        </button>
      </div>
    </div>
    <p
      v-if="sampleError"
      class="picker-error"
      role="alert"
    >
      {{ sampleError }}
    </p>

    <!-- Backdrop -->
    <div
      v-if="showPicker"
      class="picker-backdrop"
      @click="showPicker = false"
    />
  </div>
</template>

<style scoped>
.asset-picker {
  position: relative;
  width: 100%;
}

.picker-label {
  display: block;
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-500);
  margin-bottom: var(--space-1);
}

.asset-preview {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-sm);
  background: var(--color-neutral-50);
  transition: all var(--transition-fast);
}

.asset-preview:hover {
  border-color: var(--color-neutral-300);
  background: var(--color-neutral-0);
}

/* The opener: a transparent, full-width button so the whole row activates the picker by keyboard. */
.asset-open {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: 1;
  min-width: 0;
  padding: 0;
  margin: 0;
  background: transparent;
  border: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-align: left;
}

.asset-open:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 2px;
  border-radius: var(--radius-xs);
}

.preview-image {
  width: 32px;
  height: 32px;
  object-fit: cover;
  border-radius: var(--radius-xs);
}

.preview-icon {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--color-neutral-100);
  border-radius: var(--radius-xs);
  color: var(--color-neutral-400);
}

.preview-name {
  flex: 1;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.clear-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  background: var(--color-neutral-200);
  border: none;
  border-radius: var(--radius-xs);
  color: var(--color-neutral-600);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.clear-btn:hover {
  background: var(--color-error-100);
  color: var(--color-error-600);
}

.preview-empty {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--color-neutral-400);
  font-size: var(--font-size-sm);
}

.picker-dropdown {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  margin-top: 4px;
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-sm);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  z-index: 1000;
  max-height: 240px;
  overflow-y: auto;
}

.picker-empty {
  padding: var(--space-4);
  text-align: center;
  color: var(--color-neutral-400);
  font-size: var(--font-size-sm);
}

.picker-list {
  padding: var(--space-1);
}

.picker-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2);
  background: transparent;
  border: none;
  border-radius: var(--radius-xs);
  cursor: pointer;
  transition: background var(--transition-fast);
  text-align: left;
}

.picker-item:hover {
  background: var(--color-neutral-100);
}

.picker-item.selected {
  background: var(--color-primary-50);
}

.item-thumbnail {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--color-neutral-100);
  border-radius: var(--radius-xs);
  color: var(--color-neutral-400);
}

.item-info {
  flex: 1;
  overflow: hidden;
}

.item-name {
  display: block;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-type {
  display: block;
  font-size: 10px;
  color: var(--color-neutral-400);
  text-transform: capitalize;
}

.picker-samples .item-type {
  text-transform: none;
}

.picker-group {
  padding: var(--space-1) var(--space-2);
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-500);
}

.picker-samples {
  border-top: 1px solid var(--color-neutral-200);
}

.picker-error {
  margin: var(--space-1) 0 0;
  font-size: var(--font-size-xs);
  color: var(--color-error-600);
}

.picker-backdrop {
  position: fixed;
  inset: 0;
  z-index: 999;
}
</style>
