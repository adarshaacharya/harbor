// The top bar: one dropdown box that moves and resizes between Product, Channels and Resources
// (the Stripe pattern), the phone sheet, and the hairline once the page scrolls.
import { animate } from 'motion'

const header = document.querySelector<HTMLElement>('[data-header]')!
const mm = header.querySelector<HTMLElement>('[data-mm]')!
const box = mm.querySelector<HTMLElement>('[data-box]')!
const triggers = [...header.querySelectorAll<HTMLButtonElement>('[data-trigger]')]
const panels = new Map([...box.querySelectorAll<HTMLElement>('[data-panel]')].map((p) => [p.dataset.panel!, p]))
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const spring = still ? { duration: 0 } : { type: 'spring' as const, bounce: 0, duration: 0.38 }
const fade = still ? { duration: 0 } : { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] as const }

let current: string | null = null
let closeTimer = 0

const order = (id: string) => triggers.findIndex((t) => t.dataset.trigger === id)

// Where the box sits: centred under its trigger, kept inside the page's edges.
function place(id: string) {
  const panel = panels.get(id)!
  const trigger = triggers[order(id)]!
  const w = panel.offsetWidth, h = panel.offsetHeight
  const t = trigger.getBoundingClientRect()
  const edge = Math.max(16, (innerWidth - 1216) / 2)
  const x = Math.min(Math.max(t.left + t.width / 2 - w / 2, edge), innerWidth - edge - w)
  return { w, h, x }
}

function open(id: string) {
  clearTimeout(closeTimer)
  if (id === current) return
  const next = panels.get(id)!
  const prev = current ? panels.get(current)! : null
  const { w, h, x } = place(id)
  const dir = prev && order(id) < order(current!) ? -1 : 1

  triggers.forEach((t) => t.setAttribute('aria-expanded', String(t.dataset.trigger === id)))
  panels.forEach((p) => { const on = p === next; p.inert = !on; p.classList.toggle('is-on', on) })

  if (!prev) {
    // first open: the box appears where it belongs, then fades and settles in
    animate(box, { width: w, height: h, x }, { duration: 0 })
    mm.classList.add('is-open')
    animate(box, { opacity: [0, 1], y: [-6, 0], scale: [0.98, 1] }, fade)
    animate(next, { opacity: 1, x: 0 }, { duration: 0 })
  } else {
    animate(box, { width: w, height: h, x }, spring)
    animate(prev, { opacity: 0, x: -dir * 28 }, fade)
    animate(next, { opacity: [0, 1], x: [dir * 28, 0] }, fade)
  }
  current = id
}

function close() {
  if (!current) return
  const was = current
  current = null
  triggers.forEach((t) => t.setAttribute('aria-expanded', 'false'))
  animate(box, { opacity: 0, y: -6, scale: 0.98 }, fade).then(() => {
    if (current) return
    mm.classList.remove('is-open')
    panels.forEach((p) => { p.inert = true; p.classList.remove('is-on') })
  })
  return was
}
const closeSoon = () => { clearTimeout(closeTimer); closeTimer = window.setTimeout(close, 160) }

panels.forEach((p) => { p.inert = true })
for (const t of triggers) {
  const id = t.dataset.trigger!
  t.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') open(id) })
  t.addEventListener('click', () => (current === id ? close() : open(id)))
  t.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown') return
    e.preventDefault()
    open(id)
    panels.get(id)!.querySelector<HTMLElement>('a')?.focus()
  })
}
header.querySelector('.menu')!.addEventListener('pointerleave', closeSoon)
box.addEventListener('pointerenter', () => clearTimeout(closeTimer))
box.addEventListener('pointerleave', closeSoon)
header.querySelectorAll('.menu > a, .logo, .header-end').forEach((el) => el.addEventListener('pointerenter', () => current && closeSoon()))
addEventListener('pointerdown', (e) => { if (current && !header.contains(e.target as Node)) close() })
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  const was = close()
  if (was) triggers[order(was)]?.focus()
  setSheet(false)
})
box.addEventListener('focusout', (e) => { if (!header.contains(e.relatedTarget as Node)) close() })
addEventListener('resize', close)

// the hairline once scrolled
const onScroll = () => header.classList.toggle('is-scrolled', scrollY > 8)
addEventListener('scroll', onScroll, { passive: true })
onScroll()

// the phone sheet
const sheetButton = header.querySelector<HTMLButtonElement>('[data-menu]')!
function setSheet(on: boolean) {
  document.documentElement.classList.toggle('menu-open', on)
  sheetButton.setAttribute('aria-expanded', String(on))
  sheetButton.setAttribute('aria-label', on ? 'Close menu' : 'Open menu')
}
sheetButton.addEventListener('click', () => setSheet(sheetButton.getAttribute('aria-expanded') !== 'true'))
header.querySelectorAll('[data-close]').forEach((a) => a.addEventListener('click', () => setSheet(false)))
