/** What a phone calls itself when it asks to join, so whoever is at the computer knows which it is. */
export function phoneName(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): string {
  const ua = nav.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  // An iPad says it's a Mac; no Mac has a touch screen.
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return 'iPad'
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet'
  if (/Macintosh/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows computer'
  return 'Another device'
}
