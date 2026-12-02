import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useUIStore } from '@/stores/ui'

describe('UI Store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('should have correct initial state', () => {
    const store = useUIStore()

    expect(store.sidebarOpen).toBe(true)
    expect(store.propertiesPanelOpen).toBe(true)
    expect(store.shaderEditorOpen).toBe(false)
    expect(store.zoom).toBe(1)
    expect(store.selectedNodes).toEqual([])
    expect(store.theme).toBe('light')
  })

  it('requestNodeAdd queues node types and bumps the nonce; closes the palette on mobile', () => {
    const store = useUIStore()
    expect(store.pendingNodeAdds).toEqual([])

    store.requestNodeAdd('constant')
    expect(store.pendingNodeAdds).toEqual(['constant'])
    expect(store.nodeAddNonce).toBe(1)
    expect(store.sidebarOpen).toBe(true) // desktop: palette stays open

    // Multiple requests in one tick all queue (not coalesced).
    store.requestNodeAdd('add')
    store.requestNodeAdd('multiply')
    expect(store.pendingNodeAdds).toEqual(['constant', 'add', 'multiply'])
    expect(store.nodeAddNonce).toBe(3)

    // On mobile, adding closes the overlay palette so the new node is visible.
    store.setIsMobile(true)
    store.sidebarOpen = true
    store.requestNodeAdd('subtract')
    expect(store.sidebarOpen).toBe(false)
  })

  it('a tap or drop can start the node with settings (a Subflow node with its subflow chosen)', () => {
    const store = useUIStore()
    store.requestNodeAdd('subflow', { subflowId: 'sf1', label: 'Scale' })
    expect(store.pendingNodeAdds).toEqual([{ nodeType: 'subflow', data: { subflowId: 'sf1', label: 'Scale' } }])
    store.requestNodeDrop('subflow', 10, 20, { subflowId: 'sf1' })
    store.requestNodeDrop('add', 1, 2)
    expect(store.pendingNodeDrops).toEqual([
      { nodeType: 'subflow', clientX: 10, clientY: 20, data: { subflowId: 'sf1' } },
      { nodeType: 'add', clientX: 1, clientY: 2 },
    ])
  })

  it('should toggle sidebar', () => {
    const store = useUIStore()

    expect(store.sidebarOpen).toBe(true)

    store.toggleSidebar()
    expect(store.sidebarOpen).toBe(false)

    store.toggleSidebar()
    expect(store.sidebarOpen).toBe(true)
  })

  it('should manage node selection', () => {
    const store = useUIStore()

    expect(store.hasSelection).toBe(false)

    store.selectNodes(['node1', 'node2'])
    expect(store.selectedNodes).toEqual(['node1', 'node2'])
    expect(store.hasSelection).toBe(true)
    expect(store.selectionCount).toBe(2)

    store.addToSelection('node3')
    expect(store.selectedNodes).toHaveLength(3)

    store.removeFromSelection('node2')
    expect(store.selectedNodes).toEqual(['node1', 'node3'])

    store.clearSelection()
    expect(store.selectedNodes).toEqual([])
    expect(store.hasSelection).toBe(false)
  })

  it('should toggle node selection', () => {
    const store = useUIStore()

    store.toggleNodeSelection('node1')
    expect(store.selectedNodes).toContain('node1')

    store.toggleNodeSelection('node1')
    expect(store.selectedNodes).not.toContain('node1')
  })

  it('should manage zoom', () => {
    const store = useUIStore()

    expect(store.zoom).toBe(1)

    store.zoomIn()
    expect(store.zoom).toBeCloseTo(1.2, 1)

    store.zoomOut()
    expect(store.zoom).toBeCloseTo(1, 1)

    store.setZoom(2)
    expect(store.zoom).toBe(2)

    store.resetZoom()
    expect(store.zoom).toBe(1)
  })

  it('should clamp zoom values', () => {
    const store = useUIStore()

    store.setZoom(10)
    expect(store.zoom).toBe(4) // Max

    store.setZoom(0.01)
    expect(store.zoom).toBe(0.1) // Min
  })

  it('should manage grid settings', () => {
    const store = useUIStore()

    expect(store.showGrid).toBe(true)
    expect(store.snapToGrid).toBe(true)
    expect(store.gridSize).toBe(20)

    store.toggleGrid()
    expect(store.showGrid).toBe(false)

    store.toggleSnapToGrid()
    expect(store.snapToGrid).toBe(false)

    store.setGridSize(40)
    expect(store.gridSize).toBe(40)
  })

  it('should clamp grid size', () => {
    const store = useUIStore()

    store.setGridSize(5)
    expect(store.gridSize).toBe(10) // Min

    store.setGridSize(200)
    expect(store.gridSize).toBe(100) // Max
  })

  describe('notifications', () => {
    it('notify pushes a toast with a unique id and the given level; dismiss removes it', () => {
      const store = useUIStore()
      expect(store.notifications).toEqual([])

      const id1 = store.notify('Imported 2 flows', 'success', 0) // sticky (no auto-dismiss)
      const id2 = store.notify('Something failed', 'error', 0)
      expect(id1).not.toBe(id2)
      expect(store.notifications).toHaveLength(2)
      expect(store.notifications[0]).toMatchObject({ id: id1, level: 'success', message: 'Imported 2 flows' })
      expect(store.notifications[1].level).toBe('error')

      store.dismissNotification(id1)
      expect(store.notifications.map((n) => n.id)).toEqual([id2])
    })

    it('auto-dismisses after the given duration', async () => {
      const store = useUIStore()
      const id = store.notify('temp', 'info', 10)
      expect(store.notifications.some((n) => n.id === id)).toBe(true)
      await new Promise((r) => setTimeout(r, 25))
      expect(store.notifications.some((n) => n.id === id)).toBe(false)
    })
  })

  describe('Bluetooth device manager (pair-from-node target)', () => {
    it('opens with no target for the default "drop a new node" flow', () => {
      const store = useUIStore()
      expect(store.bluetoothPairTarget).toBeNull()

      store.openBluetoothDeviceManager()
      expect(store.bluetoothDeviceManagerOpen).toBe(true)
      expect(store.bluetoothPairTarget).toBeNull()
    })

    it('opens with a target to bind a paired device to an existing node', () => {
      const store = useUIStore()
      store.openBluetoothDeviceManager({ nodeId: 'n1', nodeType: 'muse-eeg', label: 'Muse EEG' })
      expect(store.bluetoothDeviceManagerOpen).toBe(true)
      expect(store.bluetoothPairTarget).toEqual({
        nodeId: 'n1',
        nodeType: 'muse-eeg',
        label: 'Muse EEG',
      })
    })

    it('clears the target on close so a later header-open starts targetless', () => {
      const store = useUIStore()
      store.openBluetoothDeviceManager({ nodeId: 'n1', nodeType: 'muse-eeg' })
      store.closeBluetoothDeviceManager()
      expect(store.bluetoothDeviceManagerOpen).toBe(false)
      expect(store.bluetoothPairTarget).toBeNull()

      store.openBluetoothDeviceManager()
      expect(store.bluetoothPairTarget).toBeNull()
    })
  })

  describe('Help modal', () => {
    it('opens, closes, and toggles', () => {
      const store = useUIStore()
      expect(store.helpOpen).toBe(false)

      store.openHelp()
      expect(store.helpOpen).toBe(true)

      store.closeHelp()
      expect(store.helpOpen).toBe(false)

      store.toggleHelp()
      expect(store.helpOpen).toBe(true)
      store.toggleHelp()
      expect(store.helpOpen).toBe(false)
    })
  })
})
