/**
 * What a Console node prints: `console.log(line, value)`, which DevTools shows and the Debug panel
 * captures. A module of its own so the vector recorders can log each print as a host call; the
 * native host prints it to stderr.
 */
export function printToConsole(line: string, value: unknown): void {
  console.log(line, value)
}
