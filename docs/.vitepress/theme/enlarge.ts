/** A page's pictures open large when they're pressed: whole flows are wider than a page's text. */
import { onContentUpdated } from 'vitepress'

function open(img: HTMLImageElement): void {
  const dialog = document.createElement('dialog')
  dialog.className = 'enlarged'
  dialog.setAttribute('aria-label', img.alt)
  const copy = dialog.appendChild(new Image())
  copy.src = img.src
  copy.alt = img.alt
  dialog.addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', () => { dialog.remove(); img.focus() })
  document.body.append(dialog)
  dialog.showModal()
}

/** Called once, in the layout. */
export function useEnlarge(): void {
  onContentUpdated(() => {
    for (const img of document.querySelectorAll<HTMLImageElement>('.vp-doc :not(a) > img')) {
      if (img.tabIndex === 0) continue
      img.tabIndex = 0
      img.title = 'Enlarge'
      img.addEventListener('click', () => open(img))
      img.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(img) })
    }
  })
}
