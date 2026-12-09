// The feature grid's small scenes and its detail panel (components/Bento.astro).
// After Stripe's grid: a card rests as a finished picture; with a mouse its scene plays while
// hovered and resets on leave, on a touch screen it plays once when the card is on screen.
// Controls inside a card (groups, switches, languages, apps, bars, copy) work on their own.
// The + (the whole card) opens one shared dialog that grows out of the card (a FLIP with Motion).
// With reduced motion, scenes don't play and the panel opens without growing.
import { animate, inView, stagger } from 'motion'

type Scene = { play?: () => void; rest?: () => void }

const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const fine = matchMedia('(hover: hover) and (pointer: fine)').matches
const ease = [0.32, 0.72, 0, 1] as const
const all = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode) => [...root.querySelectorAll<T>(sel)]
const one = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode) => root.querySelector<T>(sel)!
const on = (el: Element, yes = true) => el.classList.toggle('is-on', yes)
const press = (els: HTMLElement[], i: number) => els.forEach((e, j) => e.setAttribute('aria-pressed', String(j === i)))
const heads = (card: HTMLElement, i: number) => all('[data-head]', card).forEach((h, j) => { h.classList.toggle('flex', j === i); h.classList.toggle('hidden', j !== i) })

// Timers that belong to one card, cleared together.
function clock() {
  let ids: number[] = []
  return {
    later(ms: number, fn: () => void) { ids.push(window.setTimeout(fn, ms)) },
    clear() { ids.forEach(clearTimeout); ids = [] },
  }
}

// Types text into an element, one character at a time.
function type(t: ReturnType<typeof clock>, el: HTMLElement, text: string, each: number, done: () => void) {
  el.textContent = ''
  ;[...text].forEach((_, i) => t.later(i * each, () => { el.textContent = text.slice(0, i + 1) }))
  t.later(text.length * each + 60, done)
}

const scenes: Record<string, (card: HTMLElement, t: ReturnType<typeof clock>) => Scene> = {
  cust(card, t) {
    const people = all('[data-person]', card)
    const rows = all('[data-group]', card)
    const pick = (i: number) => { people.forEach((p, j) => on(p, j === i)); press(rows, i) }
    rows.forEach((r, i) => {
      r.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { t.clear(); pick(i) } })
      r.addEventListener('click', () => { t.clear(); pick(i) })
    })
    return {
      play() { t.clear(); [1, 2, 3, 0].forEach((i, k) => t.later(450 + k * 1100, () => pick(i))) },
      rest() { t.clear(); pick(0) },
    }
  },

  follow(card) {
    const count = one('[data-count]', card)
    const switches = all('[data-switch]', card)
    switches.forEach((s) => s.addEventListener('click', () => {
      s.setAttribute('aria-pressed', String(s.getAttribute('aria-pressed') !== 'true'))
      count.textContent = String(switches.filter((x) => x.getAttribute('aria-pressed') === 'true').length)
    }))
    return {}
  },

  cat(card, t) {
    const toast = one('[data-toast]', card)
    const row = one('[data-size="M"]', card)
    const set = (n: number, w: number, low: boolean) => {
      one('[data-num]', row).textContent = String(n)
      one('[data-bar]', row).style.width = `${w * 100}%`
      row.classList.toggle('is-low', low)
    }
    return {
      play() {
        t.clear()
        t.later(200, () => on(toast))
        t.later(700, () => set(2, 0.23, true))
        t.later(2600, () => on(toast, false))
      },
      rest() { t.clear(); on(toast, false); set(3, 0.35, false) },
    }
  },

  book(card, t) {
    const free = one('[data-free]', card)
    const booked = one('[data-booked]', card)
    const fill = (yes: boolean) => { free.classList.toggle('is-off', yes); on(booked, yes) }
    return {
      play() { t.clear(); t.later(350, () => fill(true)) },
      rest() { t.clear(); fill(false) },
    }
  },

  reports(card) {
    const total = one('[data-total]', card)
    const bars = all('[data-bar]', card)
    const tip = one('[data-tip]', card)
    bars.forEach((b) => {
      b.addEventListener('pointerenter', () => {
        tip.textContent = `${b.dataset.day} · $${Number(b.dataset.amt).toLocaleString('en-US')}`
        tip.style.left = `${b.offsetLeft + b.offsetWidth / 2}px`
        on(tip)
      })
      b.addEventListener('pointerleave', () => on(tip, false))
    })
    bars.forEach((b) => { b.style.transformOrigin = 'bottom' })
    return {
      play() {
        animate(0, 6940, { duration: 0.9, ease, onUpdate: (v) => { total.textContent = `$${Math.round(v).toLocaleString('en-US')}` } })
        animate(bars, { scaleY: [0.12, 1] }, { delay: stagger(0.05), duration: 0.55, ease })
      },
    }
  },

  page(card, t) {
    const order = one('[data-order]', card)
    const bubble = one('[data-bubble]', card)
    return {
      play() {
        t.clear()
        t.later(250, () => order.classList.add('is-press'))
        t.later(420, () => order.classList.remove('is-press'))
        t.later(520, () => on(bubble))
      },
      rest() { t.clear(); order.classList.remove('is-press'); on(bubble, false) },
    }
  },

  // A chat that switches language: the customer's line, typing dots, then the reply in kind.
  lang(card, t) { return chat(card, t, false) },
  // The same, in another app: the owner's question is typed out first.
  ai(card, t) { return chat(card, t, true) },

  host(card, t) {
    const vis = one('[data-vis]', card)
    const cmd = one('[data-cmd]', card)
    const lines = all('[data-line]', card)
    const full = cmd.textContent!
    const copy = one<HTMLButtonElement>('[data-copy]', card)
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(copy.dataset.copy!)
        copy.classList.add('is-done')
        setTimeout(() => copy.classList.remove('is-done'), 1500)
      } catch {}
    })
    const done = () => { cmd.textContent = full; vis.classList.remove('is-typing'); lines.forEach((l) => l.classList.remove('is-off')) }
    return {
      play() {
        t.clear()
        lines.forEach((l) => l.classList.add('is-off'))
        vis.classList.add('is-typing')
        type(t, cmd, full, 26, () => {
          vis.classList.remove('is-typing')
          lines.forEach((l, i) => t.later(320 + i * 380, () => l.classList.remove('is-off')))
        })
      },
      rest() { t.clear(); done() },
    }
  },
}

function chat(card: HTMLElement, t: ReturnType<typeof clock>, typed: boolean): Scene {
  const lines: { q: string; a: string }[] = JSON.parse(one('[data-lines]', card).textContent!)
  const picks = all('[data-pick]', card)
  const q = one('[data-q]', card)
  const dots = one('[data-dots]', card)
  const a = one('[data-a]', card)
  let at = 0
  let cycling = false
  let left = 0

  const answer = (i: number) => {
    on(dots)
    t.later(700, () => { on(dots, false); a.textContent = lines[i]!.a; on(a) })
  }
  const show = (i: number) => {
    at = i
    press(picks, i)
    heads(card, i)
    on(a, false)
    if (typed) {
      type(t, q, lines[i]!.q, 28, () => answer(i))
    } else {
      q.textContent = lines[i]!.q
      if (!still) animate(q, { opacity: [0, 1], y: [4, 0] }, { duration: 0.25, ease })
      t.later(250, () => answer(i))
    }
  }
  // Language moves on by itself while hovered (on touch screens, one round); an app plays once.
  const next = () => {
    if (!cycling || left-- <= 0) return
    show((at + 1) % lines.length)
    t.later(3000, next)
  }
  const settle = (i: number) => { at = i; press(picks, i); heads(card, i); q.textContent = lines[i]!.q; a.textContent = lines[i]!.a; on(dots, false); on(a) }

  picks.forEach((p, i) => p.addEventListener('click', () => { cycling = false; t.clear(); still ? settle(i) : show(i) }))
  return {
    play() {
      t.clear()
      if (typed) { show(at); return }
      cycling = true
      left = fine ? Infinity : lines.length - 1
      t.later(900, next)
    },
    rest() { cycling = false; t.clear(); settle(typed ? at : 0) },
  }
}

const grid = document.querySelector<HTMLElement>('[data-bento]')
if (grid) {
  const live = new Map<HTMLElement, Scene>()

  for (const card of all('[data-card]', grid)) {
    const make = scenes[card.dataset.card!]
    const scene = make ? make(card, clock()) : {}
    live.set(card, scene)
    if (still || !scene.play) continue
    if (fine) {
      card.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') scene.play!() })
      card.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') scene.rest?.() })
    } else {
      let played = false
      inView(card, () => { if (!played) { played = true; scene.play!() } }, { amount: 0.6 })
    }
  }

  // The detail panel: one dialog, filled from the card that opened it.
  const dialog = document.querySelector<HTMLDialogElement>('[data-more]')!
  const body = one('[data-more-body]', dialog)
  let from: HTMLElement | null = null
  let closing = false

  const box = (el: Element) => el.getBoundingClientRect()
  const grow = (card: HTMLElement, out: boolean) => {
    const a = box(card)
    const b = box(dialog)
    const at = { x: a.left - b.left, y: a.top - b.top, scaleX: a.width / b.width, scaleY: a.height / b.height }
    dialog.style.transformOrigin = '0 0'
    const flat = { x: 0, y: 0, scaleX: 1, scaleY: 1 }
    return animate(dialog, {
      x: out ? [0, at.x] : [at.x, 0],
      y: out ? [0, at.y] : [at.y, 0],
      scaleX: out ? [flat.scaleX, at.scaleX] : [at.scaleX, 1],
      scaleY: out ? [flat.scaleY, at.scaleY] : [at.scaleY, 1],
      opacity: out ? [1, 0] : [0.4, 1],
    }, { duration: out ? 0.3 : 0.45, ease })
  }

  const open = (card: HTMLElement) => {
    live.get(card)?.rest?.()
    from = card
    one('[data-more-name]', dialog).textContent = one('h3', card).textContent
    one('[data-more-line]', dialog).textContent = one('p', card).textContent
    one('[data-more-points]', dialog).replaceChildren(one<HTMLTemplateElement>('template[data-points]', card).content.cloneNode(true))
    const link = one<HTMLAnchorElement>('[data-link]', card)
    one<HTMLAnchorElement>('[data-more-link]', dialog).href = link.href
    one('[data-more-cta]', dialog).textContent = link.textContent
    const picture = one('[data-vis]', card).cloneNode(true) as HTMLElement
    picture.inert = true
    one('[data-more-visual]', dialog).replaceChildren(picture)
    dialog.style.transform = ''
    dialog.style.opacity = ''
    document.documentElement.style.overflow = 'hidden'
    dialog.showModal()
    body.scrollTop = 0
    if (!still) {
      grow(card, false)
      animate(body, { opacity: [0, 1] }, { duration: 0.25, delay: 0.14 })
    }
  }

  const shut = async () => {
    if (closing || !dialog.open) return
    closing = true
    if (!still && from) {
      animate(body, { opacity: 0 }, { duration: 0.12 })
      await grow(from, true)
    }
    dialog.close()
    closing = false
  }

  dialog.addEventListener('close', () => {
    document.documentElement.style.overflow = ''
    from?.querySelector<HTMLButtonElement>('[data-open]')?.focus({ preventScroll: true })
  })
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); shut() })
  dialog.addEventListener('click', (e) => { if (e.target === dialog) shut() })
  one('[data-close]', dialog).addEventListener('click', shut)
  all('[data-open]', grid).forEach((b) => b.addEventListener('click', () => open(b.closest<HTMLElement>('[data-card]')!)))
}
