import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')

/* Render Static Site redirects directory URLs to `<dir>/index.html` BEFORE
   applying rewrites. With only /index.html, /events/<id>/ redirected to
   /events/<id>/index.html, which the catch-all rewrote to /index.html, which
   redirected to /events/index.html -> infinite loop. Emitting a real shell at
   each directory level makes those redirects land on a file instead. */
const shells = [
  ['index.html', 'events/index.html'],
  ['index.html', 'customers/events/index.html'],
]

for (const [from, to] of shells) {
  const source = join(dist, from)
  const target = join(dist, to)
  if (!existsSync(source)) {
    console.error(`SPA shell mancante: ${source}`)
    process.exit(1)
  }
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(source, target)
  console.log(`SPA shell: ${to}`)
}
