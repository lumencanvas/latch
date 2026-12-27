/**
 * Asks a server something, to find out whether it can be used (a connection's Test). Any answer is one;
 * when there's none it says why, which the browser's own "Failed to fetch" doesn't.
 */
export async function askServer(url: string, init: RequestInit = {}, timeout = 10000): Promise<Response> {
  // Without its start an address is a path on this very page, which answers.
  if (!/^(https?:\/\/|\/)/i.test(url)) throw new Error('The address has to start with http:// or https://')
  const ask = (more: RequestInit) => fetch(url, { ...more, signal: AbortSignal.timeout(timeout) })
  try {
    return await ask(init)
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') throw new Error("It didn't answer in time", { cause: e })
    // One whose answer a page isn't given goes through where the first was held back.
    const isThere = await ask({ mode: 'no-cors' }).then(() => true, () => false)
    throw new Error(isThere ? "It's there, but it doesn't let web pages use it (CORS)" : 'Nothing answers at this address', { cause: e })
  }
}
