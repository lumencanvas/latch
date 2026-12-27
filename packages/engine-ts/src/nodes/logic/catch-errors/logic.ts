/** Which nodes a Catch Errors watches (node parity plan, 4.5), pure for tests. */

/** "Webcam, abc123  Shader" → a matcher; empty watches every node. Names match case-insensitively. */
export function errorFilter(spec: string): (e: { nodeId: string; node: string; type: string }) => boolean {
  const wanted = spec.split(/[,\n]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (!wanted.length) return () => true
  return (e) => wanted.some((w) => w === e.nodeId.toLowerCase() || w === e.node.toLowerCase() || w === e.type.toLowerCase())
}
