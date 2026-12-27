import { safeStorage } from 'electron'
import { handleTrusted } from './security'

/**
 * Encrypts what a person typed as a secret (a connection's password or key) before the page saves it,
 * with a key the system keeps: Keychain, DPAPI, or the desktop's keyring on Linux. It keeps secrets out
 * of a copied profile or a backup. It is no boundary inside the app: the page can open them again.
 */

/** Linux without a keyring "encrypts" with a password that's in Chromium's source. */
const canSeal = () =>
  safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')

function each(texts: unknown, change: (text: string) => string): (string | null)[] {
  if (!Array.isArray(texts) || texts.length > 10_000) throw new Error('secrets take a list of texts')
  return texts.map((text) => {
    if (typeof text !== 'string') return null
    try { return change(text) } catch { return null }
  })
}

export function registerSecretsIpc(): void {
  // null for one that can't be: the page then keeps it as it is.
  handleTrusted('secrets:seal', (_event, texts: unknown) => {
    const can = canSeal()
    return each(texts, (text) => {
      if (!can) throw new Error('No key to seal with')
      return safeStorage.encryptString(text).toString('base64')
    })
  })
  handleTrusted('secrets:open', (_event, sealed: unknown) => each(sealed, (text) => safeStorage.decryptString(Buffer.from(text, 'base64'))))
}
