// Page life, run by Motion: headings and pictures rise in,
// lists arrive one row at a time, and the chats play out like live ones. One picture is tied to the
// scroll itself: [data-settle] grows to full size as it comes up (after Linear's hero). Without
// script, or with reduced motion, everything simply shows.
import { animate, inView, scroll, stagger } from 'motion'

const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const ease = [0.2, 0.8, 0.2, 1] as const
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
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

// A chat ([data-play]): its [data-step] parts appear in order; data-step is the pause before
// each one, and a [data-typing] part first shows typing dots.
async function play(chat: HTMLElement) {
  chat.style.opacity = ''
  for (const step of all('[data-step]', chat)) {
    const wait = Number(step.dataset.step) || 450
    if (step.hasAttribute('data-typing')) {
      step.classList.add('is-typing')
      await sleep(wait)
      step.classList.remove('is-typing')
    } else {
      await sleep(wait)
    }
    step.classList.add('is-on')
  }
}

if (!still) {
  // the chats
  for (const chat of all('[data-play]')) {
    chat.classList.add('is-armed')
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
  for (const el of all('[data-settle]')) {
    const from = matchMedia('(max-width: 860px)').matches ? 0.98 : 0.96
    el.style.transformOrigin = '50% 0'
    scroll(animate(el, { transform: [`scale(${from})`, 'scale(1)'] }, { ease: 'linear' }), { target: el, offset: ['start 0.6', 'start 0.15'] })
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
