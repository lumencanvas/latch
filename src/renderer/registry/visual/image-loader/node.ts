import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { imageLoaderState, pendingAssetLoads } from '../shared'
import { risingEdge } from '@/engine/trigger'

const definition: NodeDefinition = {
  id: 'image-loader',
  name: 'Image Loader',
  version: '1.1.0',
  category: 'visual',
  description: 'Load images from URL, file, or asset library',
  icon: 'image',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'url', type: 'string', label: 'URL' },
    { id: 'trigger', type: 'trigger', label: 'Reload' },
  ],
  outputs: [
    { id: 'texture', type: 'texture', label: 'Texture' },
    { id: 'width', type: 'number', label: 'Width' },
    { id: 'height', type: 'number', label: 'Height' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
  ],
  controls: [
    {
      id: 'assetId',
      type: 'asset-picker',
      label: 'Asset',
      default: null,
      props: { assetType: 'image' },
    },
    { id: 'url', type: 'text', label: 'Or URL', default: '' },
    {
      id: 'crossOrigin',
      type: 'select',
      label: 'Cross Origin',
      default: 'anonymous',
      props: { options: ['anonymous', 'use-credentials', 'none'] },
    },
  ],
  tags: ['image', 'picture', 'photo', 'load', 'file', 'texture', 'source', 'still'],
  info: {
    overview: 'Loads a still image from a URL, local file, or the built-in asset library and outputs it as a texture. Also provides the image dimensions and a loading state. Supports reload via trigger input.',
    tips: [
      'Use the reload trigger input to swap images at runtime without rebuilding connections.',
      'Set cross-origin to none when loading local files to avoid unnecessary CORS restrictions.',
      'The loading output can gate downstream nodes so they only process after the image is ready.',
    ],
    pairsWith: ['blend', 'shader', 'displacement', 'color-correction', 'start'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const urlInput = ctx.inputs.get('url') as string | undefined
  const urlControl = ctx.controls.get('url') as string
  const assetId = ctx.controls.get('assetId') as string | null
  const trigger = ctx.inputs.get('trigger')
  const crossOrigin = (ctx.controls.get('crossOrigin') as string) ?? 'anonymous'

  const outputs = new Map<string, unknown>()

  // Initialize state for this node
  let state = imageLoaderState.get(ctx.nodeId)
  if (!state) {
    state = { image: null, texture: null, loading: false, loadedUrl: null, error: null }
    imageLoaderState.set(ctx.nodeId, state)
  }

  // Asset takes priority over the URL input (the asset branch returns above the URL fallback).
  // RISING edge: a held-high trigger re-fetched + re-created the texture every frame the
  // previous load finished (asset branch) / every frame outright. One reload per press.
  const hasTrigger = risingEdge(ctx.nodeId, 'trigger', trigger)

  // If assetId is set, resolve it to a URL
  if (assetId) {
    const assetUrlKey = `asset:${assetId}`

    // Check if we've already loaded this asset
    if (state.loadedUrl === assetUrlKey && state.texture && !hasTrigger) {
      outputs.set('texture', state.texture)
      outputs.set('width', state.image?.naturalWidth ?? 0)
      outputs.set('height', state.image?.naturalHeight ?? 0)
      outputs.set('loading', state.loading)
      return outputs
    }

    // Start loading asset URL if not already pending. Gate on an identity change of THIS asset's
    // key (not merely "any asset already loaded") — otherwise switching from asset A to asset B
    // left the old texture forever, since loadedUrl still started with 'asset:'. loadedUrl is set
    // to assetUrlKey in every branch (success/missing/error), so this still latches per target.
    if (!pendingAssetLoads.has(ctx.nodeId) && (state.loadedUrl !== assetUrlKey || hasTrigger)) {
      state.loading = true
      state.error = null

      // Declared first: its `finally` compares the pending entry with it.
      let loadPromise: Promise<void> | undefined = undefined
      loadPromise = (async () => {
        try {
          const assetUrl = await assetStorageManager.getAssetUrl(assetId)
          // Stopped or deleted while the library looked: this state isn't the node's any more.
          if (imageLoaderState.get(ctx.nodeId) !== state) return
          if (assetUrl) {
            // Load the image from the asset URL
            const img = new Image()
            img.crossOrigin = 'anonymous'

            await new Promise<void>((resolve, reject) => {
              img.onload = () => resolve()
              img.onerror = () => reject(new Error('Failed to load asset image'))
              img.src = assetUrl
            })
            // A texture made for a state Stop or a delete let go of would never be freed.
            if (imageLoaderState.get(ctx.nodeId) !== state) return

            const renderer = getThreeShaderRenderer()
            if (state!.texture) {
              state!.texture.dispose()
            }
            state!.texture = renderer.createTexture(img, ctx.nodeId)
            state!.image = img
            state!.loadedUrl = assetUrlKey
            state!.loading = false
          } else {
            state!.error = 'Asset not found'
            state!.loading = false
            // Latch the gate so a missing asset doesn't re-fire getAssetUrl every
            // frame; a Trigger still forces a retry. (Matches the URL branch.)
            state!.loadedUrl = assetUrlKey
          }
        } catch (error) {
          state!.error = error instanceof Error ? error.message : 'Failed to load asset'
          state!.loading = false
          state!.loadedUrl = assetUrlKey
        } finally {
          // Only its own entry: after a Stop the next run's load may be the one pending.
          if (pendingAssetLoads.get(ctx.nodeId) === loadPromise) pendingAssetLoads.delete(ctx.nodeId)
        }
      })()

      pendingAssetLoads.set(ctx.nodeId, loadPromise)
    }

    outputs.set('texture', state.texture)
    outputs.set('width', state.image?.naturalWidth ?? 0)
    outputs.set('height', state.image?.naturalHeight ?? 0)
    outputs.set('loading', state.loading)
    if (state.error) {
      outputs.set('_error', state.error)
    }
    return outputs
  }

  // Fall back to URL input/control
  const url = urlInput ?? urlControl ?? ''

  if (!url) {
    outputs.set('texture', null)
    outputs.set('width', 0)
    outputs.set('height', 0)
    outputs.set('loading', false)
    return outputs
  }

  // Check if URL changed or trigger was fired
  const urlChanged = url !== state.loadedUrl

  // Start loading if needed
  if ((urlChanged || hasTrigger) && !state.loading) {
    state.loading = true
    state.loadedUrl = url
    state.error = null

    const img = new Image()
    if (crossOrigin !== 'none') {
      img.crossOrigin = crossOrigin
    }

    img.onload = () => {
      // Stopped or deleted while it loaded: a texture made for a state let go of would never be
      // freed.
      if (imageLoaderState.get(ctx.nodeId) !== state) return
      const renderer = getThreeShaderRenderer()
      // Dispose old texture if exists
      if (state!.texture) {
        state!.texture.dispose()
      }
      // Create texture from image
      const texture = renderer.createTexture(img, ctx.nodeId)
      state!.image = img
      state!.texture = texture
      state!.loading = false
    }

    img.onerror = () => {
      if (imageLoaderState.get(ctx.nodeId) !== state) return
      state!.loading = false
      state!.error = 'Failed to load image'
      state!.image = null
      state!.texture?.dispose()
      state!.texture = null
    }

    img.src = url
  }

  outputs.set('texture', state.texture)
  outputs.set('width', state.image?.naturalWidth ?? 0)
  outputs.set('height', state.image?.naturalHeight ?? 0)
  outputs.set('loading', state.loading)
  if (state.error) {
    outputs.set('_error', state.error)
  }

  return outputs
}

export default defineNode({ definition, executor })
