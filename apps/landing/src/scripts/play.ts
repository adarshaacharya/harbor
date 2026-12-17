// Page life, run by Motion: headings and pictures rise in,
// lists arrive one row at a time, and the chats play out like live ones. Two things are tied to the
// scroll itself: [data-settle] tips up from lying back and grows to full size as it comes up (after
// Linear's hero), and [data-recede] fades and lifts away as it reaches the top. Without script, or
// with reduced motion, everything simply shows.
import { animate, inView, scroll, stagger } from 'motion'
import { arm, play } from './chat'

const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const ease = [0.2, 0.8, 0.2, 1] as const
const all = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T & HTMLElement>(sel)]

// Hide now, show when seen. `run` gets the element once it is a fifth on screen.
function onSeen(els: HTMLElement[], run: (el: HTMLElement) => void, amount = 0.2) {
  for (const el of els) {
    el.style.opacity = '0'
    inView(el, () => { run(el) }, { amount })
  }
}
const rise = (el: Element, delay = 0) =>
  animate(el, { opacity: [0, 1], y: [24, 0], filter: ['blur(6px)', 'blur(0px)'] }, { duration: 0.7, delay, ease })

if (!still) {
  // the chats (scripts/chat.ts), except those a section plays itself ([data-scrub])
  for (const chat of all('[data-play]')) {
    if (chat.closest('[data-scrub]')) continue
    arm(chat)
    inView(chat, () => { play(chat) }, { amount: 0.4 })
  }

  // section heads: the label, the heading and its line rise in turn
  for (const head of all(':is(.head, .close-cta .wrap, [data-head])')) {
    const parts = all(':scope > :is(.eyebrow, h2, .lead, .ctas, [data-part])', head)
    parts.forEach((p) => { p.style.opacity = '0' })
    inView(head, () => { parts.forEach((p, i) => rise(p, 0.05 + i * 0.09)) }, { amount: 0.3 })
  }

  // pictures and frames rise as one
  onSeen(all('main :is(.chapter-h, .walk-visual, .os-grid, .f-visual, [data-rise])'), (el) => rise(el, 0.1), 0.15)

  // the hero's product grows from a little smaller to full size while its top travels from just below
  // the middle of the screen (about where it sits on load) to near the top
  // the hero's product lies back a little and is a little smaller on load, and stands up to full size
  // while its top travels from where it sits on load to near the top of the screen (no tilt on phones)
  for (const el of all('[data-settle]')) {
    const from = matchMedia('(max-width: 860px)').matches ? 'perspective(1800px) rotateX(0deg) scale(0.98)' : 'perspective(1800px) rotateX(10deg) scale(0.92)'
    el.style.transformOrigin = '50% 0'
    scroll(animate(el, { transform: [from, 'perspective(1800px) rotateX(0deg) scale(1)'] }, { ease: 'linear' }), { target: el, offset: ['start 0.62', 'start 0.12'] })
  }
  // the hero's words make way for it
  for (const el of all('[data-recede]')) {
    scroll(animate(el, { opacity: [1, 0], transform: ['translateY(0px)', 'translateY(-56px)'] }, { ease: 'linear' }), { target: el, offset: ['start 0.15', 'end 0.1'] })
  }

  // lists arrive a row at a time
  const rows: [string, string][] = [
    ['.scale-grid', ':scope > *'],
    ['.charge-points', ':scope > li'],
    ['.shops-points', ':scope > li'],
    ['.bento', ':scope > .bc'],
    ['.faq', ':scope > details'],
    ['.roster', '.mate'],
    ['.asks', '.ask'],
    ['.works', ':scope > li'],
    ['.logo-row', ':scope > li'],
    ['.f-points', ':scope > li'],
    ['.pa-rows', ':scope > li'],
  ]
  for (const [group, item] of rows) {
    for (const g of all(group)) {
      const items = all(item, g)
      items.forEach((i) => { i.style.opacity = '0' })
      inView(g, () => {
        animate(items, { opacity: [0, 1], y: [14, 0] }, { delay: stagger(0.07, { startDelay: 0.2 }), duration: 0.5, ease })
      }, { amount: 0.15 })
    }
  }

  // a product page's pictures: their list rows arrive one at a time (chats play on their own)
  for (const v of all('.f-visual')) {
    const items = all('ul > li', v).filter((li) => !li.closest('[data-play]')).slice(0, 14)
    if (!items.length) continue
    items.forEach((i) => { i.style.opacity = '0' })
    inView(v, () => {
      animate(items, { opacity: [0, 1], y: [10, 0] }, { delay: stagger(0.05, { startDelay: 0.35 }), duration: 0.45, ease })
    }, { amount: 0.2 })
  }

  // bars fill from the left
  for (const g of all('.cost')) {
    const bars = all('.bar i', g)
    inView(g, () => { animate(bars, { scaleX: [0, 1] }, { delay: stagger(0.06, { startDelay: 0.3 }), duration: 0.8, ease }) }, { amount: 0.3 })
  }

  // the rule that keeps money with the owner lights up last
  for (const hl of all('.rule li.hl')) {
    hl.classList.add('is-dim')
    inView(hl, () => { setTimeout(() => hl.classList.remove('is-dim'), 900) }, { amount: 1 })
  }
}
