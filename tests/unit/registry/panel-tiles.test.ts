/** The Control Panel's tiles, against the nodes they're for: a tile that sets a control its node doesn't have does nothing. */
import { describe, it, expect } from 'vitest'
import { colocatedDefinitions } from '@/registry/nodeRegistry'
import { drawnTileTypes, panelTile } from '@/registry/panelTiles'
import { tileControls } from '@/utils/controlPanelTiles'

const withTile = colocatedDefinitions.filter((d) => d.performance)

describe('Control Panel tiles', () => {
  it('each PanelTile.vue is beside a node that declares its tile', () => {
    expect(drawnTileTypes.length).toBeGreaterThan(10)
    expect(drawnTileTypes.filter((t) => !withTile.some((d) => d.id === t))).toEqual([])
  })

  it('each sets and shows only controls its node has', () => {
    for (const d of withTile) {
      const has = new Set(d.controls.map((c) => c.id))
      expect([...tileControls(d), ...(d.performance?.shows ?? [])].filter((id) => !has.has(id)), d.id).toEqual([])
    }
  })

  it('one with less than all its controls draws itself, or lays itself out', () => {
    for (const d of withTile) {
      if (d.performance?.sets) expect(panelTile(d.id) ?? d.performance.ui, d.id).toBeDefined()
    }
  })
})
