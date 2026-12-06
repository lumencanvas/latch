import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getCached, setCached, serialPorts, serialState, closeSerialConnection, type WebSerial } from '../shared'
import { DELIVER_CONTROL, deliver, newInbox, receive, type Deliver, type Inbox } from '@/engine/inbox'

const definition: NodeDefinition = {
  id: 'serial',
  name: 'Serial Port',
  version: '1.0.0',
  category: 'connectivity',
  description: 'Serial port communication (Web Serial API)',
  icon: 'usb',
  platforms: ['web', 'electron'],
  requires: ['serial'],
  inputs: [
    { id: 'send', type: 'string', label: 'Send' },
  ],
  outputs: [
    { id: 'data', type: 'string', label: 'Raw Data' },
    { id: 'line', type: 'string', label: 'Line', description: 'The line delivered this frame (Deliver: the latest, or every line in turn)' },
    { id: 'value', type: 'number', label: 'Value' },
    { id: 'received', type: 'trigger', label: 'Received', description: 'Pulses for each line delivered (in Latest, once a frame when any arrived)' },
    { id: 'lines', type: 'array', label: 'Lines', description: 'Every complete line since the last frame, oldest first' },
    { id: 'dropped', type: 'number', label: 'Dropped', description: 'Lines lost because the queue was full (Every message)' },
    { id: 'connected', type: 'boolean', label: 'Connected' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'baudRate', type: 'select', label: 'Baud Rate', default: 9600, props: { options: [9600, 19200, 38400, 57600, 115200] } },
    { id: 'connect', type: 'toggle', label: 'Connect', default: false },
    DELIVER_CONTROL,
  ],
  tags: ['serial', 'usb', 'uart', 'arduino', 'port', 'hardware'],
  info: {
    overview: 'Communicates with hardware over a serial port using the Web Serial API. Received data is available as raw bytes, parsed lines, or a numeric value. Common uses include reading from Arduino boards, microcontrollers, and other serial peripherals.',
    tips: [
      'Select 115200 baud when working with modern Arduino boards that default to that speed.',
      'Use the Line output for line-delimited protocols like those from many sensor boards; Lines has every line that arrived since the last frame.',
      'Send text commands through the Send input to control serial devices interactively.',
    ],
    pairsWith: ['json-parse', 'expression', 'monitor', 'console', 'trigger'],
  },
}

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const baudRate = (ctx.controls.get('baudRate') as number) ?? 9600
  const connect = (ctx.controls.get('connect') as boolean) ?? false
  const sendData = ctx.inputs.get('send') as string | undefined

  const outputs = new Map<string, unknown>()

  // Check if Web Serial API is available
  if (!('serial' in navigator)) {
    outputs.set('data', null)
    outputs.set('connected', false)
    outputs.set('error', 'Web Serial API not supported')
    return outputs
  }

  const serialKey = `${ctx.nodeId}:serial`
  const failedKey = `${ctx.nodeId}:connectFailed`
  const sendKey = `${ctx.nodeId}:lastSend`
  let connection = serialPorts.get(serialKey)

  // Turning Connect off re-arms a failed/cancelled attempt.
  if (!connect) serialState.delete(failedKey)

  // Handle connection. One attempt per Connect toggle: a cancelled/failed requestPort() used to
  // retry EVERY frame, re-popping the browser's port chooser in an endless loop.
  if (connect && !connection && !serialState.get(failedKey)) {
    try {
      // Request port (this will show a browser dialog)
      const port = await (navigator as Navigator & { serial: WebSerial }).serial.requestPort()
      await port.open({ baudRate })

      connection = { port, reader: null }
      serialPorts.set(serialKey, connection)
      setCached(serialState, `${ctx.nodeId}:connected`, true)
      setCached(serialState, `${ctx.nodeId}:error`, null)
      serialState.delete(sendKey) // fresh link — re-send the current value

      // Start reading
      if (port.readable) {
        const reader = port.readable.getReader()
        connection.reader = reader

        // Maximum buffer size to prevent unbounded memory growth (64KB)
        const MAX_BUFFER_SIZE = 64 * 1024
        // One decoder for the link, streaming: a character whose bytes arrive in two reads (the ° of
        // "25.3°C") used to come out as two replacement characters.
        const decoder = new TextDecoder()

        // Read loop
        const readLoop = async () => {
          try {
            while (connection && connection.reader) {
              const { value, done } = await connection.reader.read()
              if (done) break
              if (value) {
                const text = decoder.decode(value, { stream: true })
                let existingData = getCached<string>(`${ctx.nodeId}:data`, '')

                // Cap buffer size to prevent unbounded memory growth
                const newData = existingData + text
                if (newData.length > MAX_BUFFER_SIZE) {
                  // Keep only the most recent data, truncating from the start
                  existingData = newData.slice(-MAX_BUFFER_SIZE)
                } else {
                  existingData = newData
                }
                setCached(serialState, `${ctx.nodeId}:data`, existingData)

                // Every complete line goes to the inbox (it used to keep only the last of a chunk, so a
                // board printing faster than the frame rate lost lines); the unfinished tail waits.
                const { lines, rest } = takeLines(getCached<string>(`${ctx.nodeId}:partial`, '') + text)
                setCached(serialState, `${ctx.nodeId}:partial`, rest.slice(-MAX_BUFFER_SIZE))
                const inbox = lineInbox(ctx.nodeId)
                for (const line of lines) receive(inbox, line)
              }
            }
          } catch (error) {
            if ((error as Error).name !== 'NetworkError') {
              console.error('[Serial] Read error:', error)
              setCached(serialState, `${ctx.nodeId}:error`, (error as Error).message)
            }
          }
        }
        // Handle promise to prevent unhandled rejection
        const conn = connection
        readLoop().catch((error) => {
          console.error('[Serial] Unhandled read loop error:', error)
          setCached(serialState, `${ctx.nodeId}:error`, (error as Error).message ?? 'Read loop error')
        }).finally(() => {
          // The loop ends on unplug/device error too. If this link is still the live one, drop it
          // so `connected` stops reading true and a Connect off→on re-opens the port.
          if (serialPorts.get(serialKey) !== conn) return
          serialPorts.delete(serialKey)
          closeSerialConnection(conn)
          setCached(serialState, `${ctx.nodeId}:connected`, false)
          serialState.set(failedKey, true)
        })
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      setCached(serialState, `${ctx.nodeId}:error`, errorMsg)
      setCached(serialState, `${ctx.nodeId}:connected`, false)
      serialState.set(failedKey, true)
    }
  }

  // Handle disconnect
  if (!connect && connection) {
    // Cancel + release the reader BEFORE close(): the old path cancelled but kept the lock,
    // so port.close() rejected and the port stayed open (a later re-open then failed).
    serialPorts.delete(serialKey)
    closeSerialConnection(connection)
    connection = undefined
    setCached(serialState, `${ctx.nodeId}:connected`, false)
    serialState.delete(sendKey)
  }

  // Send data — SEND-ON-CHANGE (no trigger port, so a value change is the correct gate;
  // writing every frame opened a writer + wrote to the port ~60×/s). An empty/absent value
  // re-arms it, so sending the same command twice works via send → '' → send.
  if (!sendData) serialState.delete(sendKey)
  if (connection && sendData && connection.port.writable && serialState.get(sendKey) !== sendData) {
    // One attempt per value: a write that fails isn't retried every frame.
    serialState.set(sendKey, sendData)
    try {
      const writer = connection.port.writable.getWriter()
      try {
        await writer.write(new TextEncoder().encode(sendData))
      } finally {
        writer.releaseLock() // a failed write must not leave the stream locked forever
      }
      setCached(serialState, `${ctx.nodeId}:error`, null)
    } catch (error) {
      console.error('[Serial] Write error:', error)
      setCached(serialState, `${ctx.nodeId}:error`, `Write failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  outputs.set('data', getCached(`${ctx.nodeId}:data`, ''))
  const got = deliver(lineInbox(ctx.nodeId), (ctx.controls.get('deliver') as Deliver) ?? 'latest')
  if (got.received && got.item !== undefined) {
    setCached(serialState, `${ctx.nodeId}:line`, got.item)
    const num = parseFloat(got.item)
    if (!isNaN(num)) setCached(serialState, `${ctx.nodeId}:value`, num)
  }
  outputs.set('received', got.received)
  outputs.set('lines', got.batch)
  outputs.set('dropped', got.dropped)
  outputs.set('line', getCached(`${ctx.nodeId}:line`, ''))
  outputs.set('value', getCached(`${ctx.nodeId}:value`, 0))
  outputs.set('connected', getCached(`${ctx.nodeId}:connected`, false))
  outputs.set('error', getCached(`${ctx.nodeId}:error`, null))

  return outputs
}

/** The complete lines in what has arrived (CRLF or LF), and the unfinished rest. */
export function takeLines(pending: string): { lines: string[]; rest: string } {
  const parts = pending.split('\n')
  const rest = parts.pop() ?? ''
  return { lines: parts.map((l) => l.replace(/\r$/, '')), rest }
}

/** The node's complete lines between frames (every message counts, plan E1), kept with its serial state. */
function lineInbox(nodeId: string): Inbox<string> {
  let box = serialState.get(`${nodeId}:lines`) as Inbox<string> | undefined
  if (!box) {
    box = newInbox<string>()
    serialState.set(`${nodeId}:lines`, box)
  }
  return box
}

export default defineNode({ definition, executor })
