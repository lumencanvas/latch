import { copyFileSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { defineConfig, type MarkdownRenderer } from 'vitepress'
import { slugOf } from '../../src/renderer/utils/nodeDocs'

/**
 * latch.design/docs: these same files, as a site (`npm run docs:build` writes it into the web
 * build). They're read on GitHub too, so they keep plain relative links; a link that leaves the
 * site (the code, the working notes in `agents/`) becomes one to GitHub here.
 */
const DOCS = resolve(import.meta.dirname, '..')
const REPO = 'https://github.com/lumencanvas/latch'
/** Not pages: working notes, and the model reference, served whole at /llms-full.txt. */
const NOT_PAGES = ['agents/**', 'LLM_REFERENCE.md']
const ELSEWHERE: Record<string, string> = {
  'LLM_REFERENCE.md': 'https://latch.design/llms-full.txt',
  // A page of its own, beside the site (`buildEnd` puts it there).
  'design-system.html': 'https://latch.design/docs/design-system.html',
}

/** The node reference's categories, from its own catalogue table. */
const categories = [...readFileSync(resolve(DOCS, 'nodes/README.md'), 'utf8').matchAll(/^\| \[([^\]]+)\]\(\.\/([\w-]+)\.md\) \| \d+ \|/gm)]
  .map(([, text, page]) => ({ text, link: `/nodes/${page}` }))

/** The app's logo, drawn for a dark page; `ink` redraws its lines for a light one. */
function logo(ink = '#f5f2eb'): string {
  const svg = readFileSync(resolve(DOCS, '../public/icon.svg'), 'utf8').replaceAll('#f5f2eb', ink)
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
}

function markdown(md: MarkdownRenderer): void {
  md.core.ruler.push('links-out', (state) => {
    const page = resolve(DOCS, (state.env as { relativePath: string }).relativePath)
    for (const token of state.tokens.flatMap((t) => t.children ?? [])) {
      const href = token.type === 'link_open' ? token.attrGet('href') : null
      if (!href || /^([a-z]+:|#|\/)/i.test(href)) continue
      const [path, hash] = href.split('#')
      const file = relative(DOCS, resolve(dirname(page), path))
      const to = ELSEWHERE[file]
        ?? (/^(\.\.|agents)\//.test(file) ? `${REPO}/blob/main/${relative(resolve(DOCS, '..'), resolve(DOCS, file))}`
          : path.replace(/README\.md$/, 'index.md'))
      token.attrSet('href', hash ? `${to}#${hash}` : to)
    }
  })
  // `{{name}}` in the text is a template a node takes, not one of Vue's.
  const text = md.renderer.rules.text!
  md.renderer.rules.text = (...args) => text(...args).replaceAll('{{', '<span v-pre>{{</span>')
}

export default defineConfig({
  title: 'LATCH',
  description: 'Docs for LATCH, the open-source node environment for live visuals, sound, interaction and devices.',
  base: '/docs/',
  outDir: resolve(DOCS, '../dist/web/docs'),
  cacheDir: resolve(DOCS, '../node_modules/.cache/vitepress'),
  srcExclude: NOT_PAGES,
  // GitHub shows a folder's README; the site, its index.
  rewrites: { 'README.md': 'index.md', 'nodes/README.md': 'nodes/index.md', 'tutorials/README.md': 'tutorials/index.md' },
  cleanUrls: true,
  // A category's outline is its nodes, not every node's Inputs and Outputs.
  transformPageData: (page) => {
    if (categories.some((c) => `${c.link}.md` === `/${page.relativePath}`)) page.frontmatter.outline = 2
  },
  buildEnd: ({ outDir }) => copyFileSync(resolve(DOCS, 'design-system.html'), resolve(outDir, 'design-system.html')),
  // Light until a reader picks dark. VitePress' types only know 'dark' here; its code takes either.
  appearance: { initialValue: 'light' as 'dark' },
  head: [
    ['link', { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' }],
    // Before 1.22 the site followed the system, and wrote that down as if the reader had chosen it.
    ['script', {}, `if (localStorage['vitepress-theme-appearance'] === 'auto' && !localStorage['latch-docs-light']) delete localStorage['vitepress-theme-appearance']
localStorage['latch-docs-light'] = '1'`],
  ],
  // GitHub's anchors, which the links between these files use.
  markdown: { config: markdown, anchor: { slugify: slugOf } },
  themeConfig: {
    logo: { dark: logo(), light: logo('#1f1f1f'), alt: '' },
    nav: [
      { text: 'Learn', link: '/tutorials/', activeMatch: '^/tutorials/|getting-started' },
      { text: 'Guides', link: '/guide/control-panel' },
      { text: 'Nodes', link: '/nodes/', activeMatch: '^/nodes/(?!contributing)' },
      { text: 'Open LATCH', link: 'https://latch.design', target: '_self' },
    ],
    // By what a reader came for (diataxis.fr): lessons, how to do one thing, why it's so, and what exactly.
    sidebar: [
      {
        text: 'Learn',
        items: [
          { text: 'Getting started', link: '/guide/getting-started' },
          { text: 'All tutorials', link: '/tutorials/' },
          { text: 'Your first picture', link: '/tutorials/first-picture' },
          { text: 'Make it move', link: '/tutorials/make-it-move' },
          {
            text: 'Pictures',
            collapsed: false,
            items: [
              { text: 'A glitch mirror', link: '/tutorials/glitch-mirror' },
              { text: 'Visuals that move to music', link: '/tutorials/music-visuals' },
              { text: 'Paint in the air', link: '/tutorials/air-painting' },
            ],
          },
          {
            text: 'Sound',
            collapsed: false,
            items: [
              { text: 'Your first sound', link: '/tutorials/first-sound' },
              { text: 'A synth with a wobble', link: '/tutorials/synth' },
              { text: 'A beat that plays itself', link: '/tutorials/beat' },
            ],
          },
          {
            text: '3D',
            collapsed: false,
            items: [
              { text: '1. A ring in space', link: '/tutorials/3d-1-shape' },
              { text: '2. Metal and light', link: '/tutorials/3d-2-light' },
              { text: '3. Three hundred at once', link: '/tutorials/3d-3-crowd' },
              { text: '4. A city that dances', link: '/tutorials/3d-4-music' },
            ],
          },
          {
            text: 'Between screens',
            collapsed: false,
            items: [
              { text: 'A remote for another screen', link: '/tutorials/clasp-two-screens' },
              { text: 'Your camera on another screen', link: '/tutorials/clasp-video' },
            ],
          },
        ],
      },
      {
        text: 'How-to guides',
        items: [
          { text: 'When something doesn\u2019t work', link: '/guide/troubleshooting' },
          { text: 'Play with the Control Panel', link: '/guide/control-panel' },
          { text: 'Share and show a flow', link: '/guide/sharing' },
          { text: 'Make a flow an app', link: '/EXPORT_APP' },
          { text: 'Run an installation', link: '/KIOSK' },
          { text: 'Let an AI agent help', link: '/AGENT_ACCESS' },
          { text: 'Make your own nodes', link: '/guide/custom-nodes' },
          { text: 'Add a node to LATCH', link: '/nodes/contributing' },
        ],
      },
      {
        text: 'Understand',
        items: [
          { text: 'How a flow works', link: '/guide/how-a-flow-works' },
          { text: 'How 3D works', link: '/guide/how-3d-works' },
          { text: 'About CLASP', link: '/guide/about-clasp' },
          { text: 'How it runs', link: '/guide/how-it-runs' },
          { text: 'Architecture', link: '/architecture/ARCHITECTURE' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'Words you\u2019ll meet', link: '/guide/words' },
          { text: 'The editor', link: '/guide/editor' },
          { text: 'Nodes', collapsed: true, items: [{ text: 'All nodes', link: '/nodes/' }, ...categories] },
          { text: 'Port types', link: '/nodes/node-types' },
          { text: 'Node specification', link: '/architecture/NODE_SPEC' },
          { text: 'For language models', link: 'https://latch.design/llms.txt' },
        ],
      },
    ],
    outline: { level: [2, 3] },
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: REPO }],
    editLink: { pattern: `${REPO}/edit/main/docs/:path`, text: 'Edit this page on GitHub' },
  },
})
