/** A page that can't start (a player's link, a remote's) says why. Plain DOM: nothing else has loaded. */
export function showProblem(title: string, message: string): void {
  const root = document.getElementById('app') ?? document.body
  root.replaceChildren()
  const box = document.createElement('main')
  Object.assign(box.style, {
    position: 'fixed', inset: '0', display: 'grid', placeItems: 'center', padding: '24px',
    background: '#111', color: '#eee', font: '14px/1.5 ui-monospace, Menlo, monospace',
  })
  const text = document.createElement('div')
  text.style.maxWidth = '32rem'
  const h = document.createElement('h1')
  h.textContent = title
  h.style.fontSize = '20px'
  const p = document.createElement('p')
  p.textContent = message
  const a = document.createElement('a')
  a.href = '/'
  a.textContent = 'Open LATCH'
  a.style.color = '#6cf'
  text.append(h, p, a)
  box.append(text)
  root.append(box)
}
