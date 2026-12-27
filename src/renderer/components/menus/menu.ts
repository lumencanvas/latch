import type { Component } from 'vue'

export interface MenuItem {
  label: string
  icon?: Component
  title?: string
  /** It deletes something. */
  danger?: boolean
  run: () => unknown
}

export interface MenuPlace {
  x: number
  y: number
  /** What gets the focus back. */
  from: HTMLElement | null
  /** `from` is a button that also closes the menu, so pressing it isn't a press elsewhere. */
  toggles?: boolean
}

/** Under the button pressed, which opens and closes it. */
export const underButton = (e: MouseEvent): MenuPlace => ({ ...below(e.currentTarget as HTMLElement), toggles: true })

export function below(from: HTMLElement): MenuPlace {
  const r = from.getBoundingClientRect()
  return { x: r.left, y: r.bottom + 4, from }
}

/** At the pointer, or below the element for the keyboard's menu key, which has no point. */
export function atPointer(e: MouseEvent, from = e.currentTarget as HTMLElement): MenuPlace {
  return e.clientX || e.clientY ? { x: e.clientX, y: e.clientY, from } : below(from)
}
