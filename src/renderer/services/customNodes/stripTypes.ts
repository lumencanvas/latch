/**
 * An `executor.ts` as JavaScript, by taking its types off, as the desktop app and the native host do
 * (Node's `stripTypeScriptTypes`, swc). They refuse what would need compiling, so this does too: a node
 * that loads here loads there. TypeScript is fetched the first time one is added.
 */
export async function stripTypes(source: string): Promise<string> {
  const { default: ts } = await import('typescript')
  const FILE = 'executor.ts'
  const options = {
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext,
    erasableSyntaxOnly: true, verbatimModuleSyntax: true, noLib: true, noResolve: true, types: [],
  }
  const file = ts.createSourceFile(FILE, source, options.target, true)
  let code = ''
  const program = ts.createProgram([FILE], options, {
    getSourceFile: (name) => (name === FILE ? file : undefined),
    writeFile: (_, js) => { code = js },
    fileExists: (name) => name === FILE,
    readFile: (name) => (name === FILE ? source : undefined),
    getDefaultLibFileName: () => 'lib.d.ts',
    getCurrentDirectory: () => '',
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
  })
  // The types themselves aren't checked: only that the file can be read, and holds nothing to compile.
  const NEEDS_COMPILING = 1294
  const [problem] = [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file).filter((d) => d.code === NEEDS_COMPILING)]
  if (problem) {
    const line = file.getLineAndCharacterOfPosition(problem.start ?? 0).line + 1
    const what = problem.code === NEEDS_COMPILING ? 'this needs compiling, and only types can be taken off' : ts.flattenDiagnosticMessageText(problem.messageText, ' ')
    throw new Error(`${FILE}, line ${line}: ${what}`)
  }
  program.emit(file)
  return code
}
