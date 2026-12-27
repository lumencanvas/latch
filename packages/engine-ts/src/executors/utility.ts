/**
 * The logic nodes that share this file: Is Null, Is Empty, Pass If, Default Value, Coalesce, Type Of,
 * Sample & Hold, Latch and Dispatch. The rest have theirs in `nodes/`.
 */

import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { risingEdge } from '@/engine/trigger'
import { defineNodeState } from '@/engine/nodeState'

// ============================================================================
// State Management for Stateful Nodes
// ============================================================================
// Each group uses defineNodeState, which auto-registers its gc/dispose path with
// the engine's generic lifecycle loop — no bespoke gc/disposeAll to hand-wire.

// Sample & Hold state: stores held value
export const sampleHoldValue = defineNodeState<unknown>({ label: 'sample-hold' })

// Latch state: stores boolean state
export const latchState = defineNodeState<boolean>({ label: 'latch' })

// ============================================================================
// Value Checking Nodes
// ============================================================================

export const isNullExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const result = value === null || value === undefined
  return new Map([['result', result ? 1 : 0]])
}

export const isEmptyExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')

  let isEmpty = false
  let type = 'not-empty'

  if (value === null) {
    isEmpty = true
    type = 'null'
  } else if (value === undefined) {
    isEmpty = true
    type = 'undefined'
  } else if (typeof value === 'string' && value === '') {
    isEmpty = true
    type = 'empty-string'
  } else if (Array.isArray(value) && value.length === 0) {
    isEmpty = true
    type = 'empty-array'
  }

  const outputs = new Map<string, unknown>()
  outputs.set('result', isEmpty ? 1 : 0)
  outputs.set('type', type)
  return outputs
}

export const passIfExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const condition = ctx.inputs.get('condition')
  const mode = (ctx.controls.get('mode') as string) ?? 'when-true'

  let shouldPass = false

  switch (mode) {
    case 'when-true':
      shouldPass = Boolean(condition)
      break
    case 'when-false':
      shouldPass = !condition
      break
    case 'when-not-null':
      shouldPass = value !== null && value !== undefined
      break
    case 'when-not-empty':
      shouldPass =
        value !== null &&
        value !== undefined &&
        !(typeof value === 'string' && value === '') &&
        !(Array.isArray(value) && value.length === 0)
      break
  }

  if (shouldPass) {
    return new Map([['result', value]])
  }

  // Block output - return empty map
  return new Map()
}

export const defaultValueExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const defaultVal = (ctx.controls.get('default') as string) ?? ''
  const treatEmptyAsNull = (ctx.controls.get('treatEmptyAsNull') as boolean) ?? true

  const isNullish = value === null || value === undefined
  const isEmpty = treatEmptyAsNull && (
    (typeof value === 'string' && value === '') ||
    (Array.isArray(value) && value.length === 0)
  )

  if (isNullish || isEmpty) {
    // Try to parse default as JSON, otherwise return as string
    try {
      return new Map([['result', JSON.parse(defaultVal)]])
    } catch {
      return new Map([['result', defaultVal]])
    }
  }

  return new Map([['result', value]])
}

export const coalesceExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const a = ctx.inputs.get('a')
  const b = ctx.inputs.get('b')
  const c = ctx.inputs.get('c')
  const d = ctx.inputs.get('d')

  // Return first non-null/undefined value
  const values = [a, b, c, d]
  for (const val of values) {
    if (val !== null && val !== undefined) {
      return new Map([['result', val]])
    }
  }

  return new Map([['result', null]])
}

// ============================================================================
// Type-Agnostic Comparison Nodes
// ============================================================================

export const typeOfExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')

  let type: string

  if (value === null) {
    type = 'null'
  } else if (value === undefined) {
    type = 'undefined'
  } else if (Array.isArray(value)) {
    type = 'array'
  } else {
    type = typeof value
  }

  return new Map([['type', type]])
}

// ============================================================================
// State/Memory Nodes
// ============================================================================

export const sampleHoldExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')

  // Sample only on the RISING EDGE of trigger (edge-triggered, as documented). A
  // held-high gate previously re-sampled every frame, making this a pass-through.
  // (AUDIT §E.)
  if (risingEdge(ctx.nodeId, 'trigger', ctx.inputs.get('trigger')) && value !== undefined) {
    sampleHoldValue.set(ctx.nodeId, value)
  }

  return new Map([['result', sampleHoldValue.get(ctx.nodeId)]])
}

export const latchExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const initialState = (ctx.controls.get('initialState') as boolean) ?? false

  // Initialize state if not exists
  if (!latchState.has(ctx.nodeId)) {
    latchState.set(ctx.nodeId, initialState)
  }

  // Edge-triggered SR latch: act on the rising edge of set/reset, not the level —
  // a held-high set/reset previously re-asserted every frame. Both edges are
  // evaluated each frame (to update their state); reset wins on a tie. (AUDIT §E.)
  const setEdge = risingEdge(ctx.nodeId, 'set', ctx.inputs.get('set'))
  const resetEdge = risingEdge(ctx.nodeId, 'reset', ctx.inputs.get('reset'))
  if (resetEdge) {
    latchState.set(ctx.nodeId, false)
  } else if (setEdge) {
    latchState.set(ctx.nodeId, true)
  }

  return new Map([['result', latchState.get(ctx.nodeId) ? 1 : 0]])
}

// ============================================================================
// Dispatch Node
// ============================================================================

function getNestedValue(obj: unknown, path: string): unknown {
  if (!path) return obj
  const parts = path.split('.')
  let current: unknown = obj
  for (const part of parts) {
    if (current === null || current === undefined) return undefined
    if (typeof current === 'object') {
      current = (current as Record<string, unknown>)[part]
    } else {
      return undefined
    }
  }
  return current
}

interface DispatchCondition {
  operator: string
  value: string
  type: string
}

function evaluateCondition(testValue: unknown, condition: DispatchCondition): boolean {
  const { operator, value: condValue, type: condType } = condition

  // No-argument operators
  if (operator === 'otherwise') return true
  if (operator === 'is true') return Boolean(testValue)
  if (operator === 'is empty') {
    return testValue === null ||
      testValue === undefined ||
      (typeof testValue === 'string' && testValue === '') ||
      (Array.isArray(testValue) && testValue.length === 0)
  }
  if (operator === 'is type') return typeof testValue === condValue

  // Coerce comparison value
  let target: unknown = condValue
  let test: unknown = testValue

  if (condType === 'number' || (!isNaN(Number(condValue)) && condValue.trim() !== '')) {
    target = Number(condValue)
    test = Number(testValue)
  }

  switch (operator) {
    case '==': return test === target
    case '!=': return test !== target
    case '>': return (test as number) > (target as number)
    case '>=': return (test as number) >= (target as number)
    case '<': return (test as number) < (target as number)
    case '<=': return (test as number) <= (target as number)
    case 'contains': return String(testValue).includes(String(condValue))
    case 'matches regex': {
      try {
        return new RegExp(condValue).test(String(testValue))
      } catch {
        return false
      }
    }
    default: return false
  }
}

export const dispatchExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const conditionsJson = (ctx.controls.get('conditions') as string) ?? '[]'
  const property = (ctx.controls.get('property') as string) ?? ''
  const checkAll = (ctx.controls.get('checkAll') as boolean) ?? false

  let conditions: DispatchCondition[]
  try {
    conditions = JSON.parse(conditionsJson)
  } catch {
    conditions = []
  }

  // Resolve property path if specified
  const testValue = property ? getNestedValue(value, property) : value

  const outputs = new Map<string, unknown>()
  for (let i = 0; i < conditions.length; i++) {
    if (evaluateCondition(testValue, conditions[i])) {
      outputs.set(`out-${i}`, value) // pass original value through
      if (!checkAll) break
    }
  }
  return outputs
}
