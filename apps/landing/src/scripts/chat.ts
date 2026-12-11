// A chat ([data-play]) whose [data-step] parts appear in order. data-step is the pause before each
// part, and a [data-typing] part first shows typing dots. It plays two ways: on a clock, like a live
// chat (play), or tied to the scroll (scrub), where the same pauses set how much scrolling each part
// takes and scrolling back hides them again. Styles: site.css "page life".

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const steps = (chat: HTMLElement) => [...chat.querySelectorAll<HTMLElement>('[data-step]')]
const pause = (step: HTMLElement) => Number(step.dataset.step) || 450

/** Hide the parts until the chat plays. */
export const arm = (chat: HTMLElement) => chat.classList.add('is-armed')

/** Show every part at once, as with no script. */
export function reset(chat: HTMLElement) {
  chat.classList.remove('is-armed')
  for (const step of steps(chat)) step.classList.remove('is-on', 'is-typing')
}

export async function play(chat: HTMLElement) {
  chat.style.opacity = ''
  for (const step of steps(chat)) {
    if (step.hasAttribute('data-typing')) {
      step.classList.add('is-typing')
      await sleep(pause(step))
      step.classList.remove('is-typing')
    } else {
      await sleep(pause(step))
    }
    step.classList.add('is-on')
  }
}

/** Show the chat as it stands `t` of the way through (0 to 1): every part is in by the end. */
export function scrub(chat: HTMLElement, t: number) {
  const parts = steps(chat)
  const total = parts.reduce((sum, s) => sum + pause(s), 0)
  let at = 0
  for (const step of parts) {
    const from = at / total
    at += pause(step)
    const on = t >= at / total
    // a typing part shows its dots over the last part of its pause
    const typing = !on && step.hasAttribute('data-typing') && t >= from + (at / total - from) * 0.35
    step.classList.toggle('is-on', on)
    step.classList.toggle('is-typing', typing)
  }
}
