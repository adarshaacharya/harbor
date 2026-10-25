import type { WidgetConfig, WidgetMessage } from '@omni/shared'
import { styles } from './styles.ts'

/**
 * Omnichannel website chat widget.
 * Embed: <script src="https://your-inbox.example/widget.js" data-key="wk_..." async></script>
 */

const OPEN_POLL_MS = 2000
const CLOSED_POLL_MS = 10_000
const TYPING_TIMEOUT_MS = 45_000

const script = document.currentScript as HTMLScriptElement | null

const icons = {
  chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.5c-.5.4-1.3.1-1.3-.6V16A2.5 2.5 0 0 1 4 13.5z" fill="currentColor"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
}

class OmnichannelWidget extends HTMLElement {
  private readonly key: string
  private readonly api: string
  private token = ''
  private config: WidgetConfig = { name: 'Chat', greeting: 'Hi! How can we help?', color: '#D4441F' }
  private messages: WidgetMessage[] = []
  private pending: { id: string; content: string }[] = []
  private open = false
  private unread = 0
  private seenCount = 0
  private typingSince = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly root: ShadowRoot

  constructor() {
    super()
    this.key = script?.dataset.key ?? this.getAttribute('data-key') ?? ''
    this.api = (script?.dataset.api ?? (script ? new URL(script.src).origin : location.origin)).replace(/\/$/, '')
    this.root = this.attachShadow({ mode: 'open' })
  }

  async connectedCallback() {
    if (!this.key) {
      console.warn('[omnichannel] widget is missing data-key')
      return
    }
    this.render()
    try {
      const res = await fetch(`${this.api}/api/widget/${this.key}/config`)
      if (res.ok) this.config = await res.json()
      await this.startSession()
      this.applyTheme()
      this.renderMessages()
      void this.poll()
    } catch (err) {
      console.warn('[omnichannel] widget failed to start', err)
    }
  }

  disconnectedCallback() {
    clearTimeout(this.timer)
  }

  private get storageKey() {
    return `omnichannel:${this.key}`
  }

  private async startSession() {
    let saved: string | null = null
    try {
      saved = localStorage.getItem(this.storageKey)
    } catch {}
    const res = await fetch(`${this.api}/api/widget/${this.key}/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(saved ? { token: saved } : {}),
    })
    if (!res.ok) throw new Error(`session ${res.status}`)
    this.token = ((await res.json()) as { token: string }).token
    try {
      localStorage.setItem(this.storageKey, this.token)
    } catch {}
  }

  private async poll() {
    clearTimeout(this.timer)
    try {
      const res = await fetch(`${this.api}/api/widget/${this.key}/messages`, {
        headers: { Authorization: `Bearer ${this.token}` },
      })
      if (res.ok) this.receive((await res.json()) as WidgetMessage[])
    } catch {}
    this.timer = setTimeout(() => void this.poll(), this.open ? OPEN_POLL_MS : CLOSED_POLL_MS)
  }

  private receive(next: WidgetMessage[]) {
    const businessCount = (list: WidgetMessage[]) => list.filter((m) => m.from === 'business').length
    const newBusiness = businessCount(next) - businessCount(this.messages)
    const changed = next.length !== this.messages.length
    this.messages = next
    // Drop optimistic copies once the server has stored them.
    const stored = new Set(next.filter((m) => m.from === 'visitor').map((m) => m.content))
    this.pending = this.pending.filter((p) => !stored.has(p.content))
    if (newBusiness > 0) this.typingSince = 0
    if (!this.open && this.seenCount < businessCount(next)) this.unread = businessCount(next) - this.seenCount
    if (this.open) this.seenCount = businessCount(next)
    if (changed || newBusiness > 0) this.renderMessages()
    this.renderBadge()
  }

  private async send(text: string) {
    const id = `local-${Date.now()}`
    this.pending.push({ id, content: text })
    this.typingSince = Date.now()
    this.renderMessages()
    const res = await fetch(`${this.api}/api/widget/${this.key}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ text }),
    }).catch(() => null)
    if (!res?.ok) {
      this.pending = this.pending.filter((p) => p.id !== id)
      this.typingSince = 0
      this.renderMessages()
      this.showError(res?.status === 429 ? 'You are sending messages too fast.' : 'Message not sent. Try again.')
      return
    }
    setTimeout(() => void this.poll(), 600)
  }

  private toggle(force?: boolean) {
    this.open = force ?? !this.open
    const panel = this.$('.panel')
    panel.hidden = !this.open
    const launcher = this.$('.launcher')
    launcher.setAttribute('aria-expanded', String(this.open))
    launcher.setAttribute('aria-label', this.open ? 'Close chat' : 'Open chat')
    if (this.open) {
      this.unread = 0
      this.seenCount = this.messages.filter((m) => m.from === 'business').length
      this.renderBadge()
      this.scrollToEnd()
      ;(this.$('textarea') as HTMLTextAreaElement).focus()
      void this.poll()
    }
  }

  private $(selector: string) {
    return this.root.querySelector(selector) as HTMLElement
  }

  private applyTheme() {
    this.style.setProperty('--omni-accent', this.config.color)
    this.$('.title').textContent = this.config.name
    this.$('.avatar').textContent = this.config.name.trim().charAt(0).toUpperCase()
  }

  private render() {
    this.root.innerHTML = `
      <style>${styles}</style>
      <section class="panel" role="dialog" aria-label="Chat" hidden>
        <header>
          <div class="avatar" aria-hidden="true"></div>
          <div class="heading">
            <div class="title"></div>
            <div class="subtitle">Replies in seconds</div>
          </div>
          <button class="icon close" aria-label="Close chat">${icons.close}</button>
        </header>
        <ol class="messages" aria-live="polite"></ol>
        <div class="error" role="alert" hidden></div>
        <form>
          <textarea rows="1" maxlength="2000" placeholder="Type a message…" aria-label="Message"></textarea>
          <button class="icon send" type="submit" aria-label="Send">${icons.send}</button>
        </form>
        <footer>Powered by <a href="https://github.com/adarshaacharya/omnichannel" target="_blank" rel="noopener">Omnichannel</a></footer>
      </section>
      <button class="launcher" aria-label="Open chat" aria-expanded="false"><span class="icon-chat">${icons.chat}</span><span class="icon-close">${icons.close}</span><span class="badge" hidden></span></button>
    `
    this.$('.launcher').addEventListener('click', () => this.toggle())
    this.$('.close').addEventListener('click', () => this.toggle(false))
    this.root.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Escape' && this.open) this.toggle(false)
    })

    const form = this.$('form') as HTMLFormElement
    const input = this.$('textarea') as HTMLTextAreaElement
    const submit = () => {
      const text = input.value.trim()
      if (!text) return
      input.value = ''
      input.style.height = ''
      void this.send(text)
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      submit()
    })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        submit()
      }
    })
    input.addEventListener('input', () => {
      input.style.height = ''
      input.style.height = `${Math.min(input.scrollHeight, 120)}px`
    })
  }

  private bubble(from: 'visitor' | 'business', text: string, extraClass = '') {
    const li = document.createElement('li')
    li.className = `msg ${from} ${extraClass}`.trim()
    li.textContent = text
    return li
  }

  private renderMessages() {
    const list = this.$('.messages')
    list.replaceChildren(
      this.bubble('business', this.config.greeting),
      ...this.messages.map((m) => this.bubble(m.from, m.content)),
      ...this.pending.map((p) => this.bubble('visitor', p.content, 'sending')),
    )
    if (this.typingSince && Date.now() - this.typingSince < TYPING_TIMEOUT_MS) {
      const typing = this.bubble('business', '', 'typing')
      typing.setAttribute('aria-label', 'Typing')
      typing.innerHTML = '<span></span><span></span><span></span>'
      list.append(typing)
    }
    this.scrollToEnd()
  }

  private renderBadge() {
    const badge = this.$('.badge')
    badge.hidden = this.unread === 0
    badge.textContent = String(this.unread)
  }

  private showError(text: string) {
    const el = this.$('.error')
    el.textContent = text
    el.hidden = false
    setTimeout(() => {
      el.hidden = true
    }, 4000)
  }

  private scrollToEnd() {
    const list = this.$('.messages')
    list.scrollTop = list.scrollHeight
  }
}

if (!customElements.get('omnichannel-widget')) {
  customElements.define('omnichannel-widget', OmnichannelWidget)
  document.body.append(document.createElement('omnichannel-widget'))
}
