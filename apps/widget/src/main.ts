import type { ArtifactCard, WidgetConfig, WidgetMessage, WidgetSession } from '@omni/shared'
import { RTL, widgetWords } from './i18n.ts'
import { styles } from './styles.ts'

/**
 * Omnichannel website chat widget.
 * Embed: <script src="https://your-inbox.example/widget.js" data-key="wk_..." async></script>
 */

// Same limits as the server (@omni/shared), repeated so the widget bundle stays free of zod.
const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

const OPEN_POLL_MS = 2000
const CLOSED_POLL_MS = 10_000
const TYPING_TIMEOUT_MS = 45_000

/** A document, audio or video the shop sent, shown in the chat. */
type SentFile = { type: string; url: string; name?: string }
// The visitor's language for the widget's own words.
const { lang, words: t } = widgetWords()
const script = document.currentScript as HTMLScriptElement | null

const icons = {
  chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.5c-.5.4-1.3.1-1.3-.6V16A2.5 2.5 0 0 1 4 13.5z" fill="currentColor"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  photo:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="10" r="1.6" fill="currentColor"/><path d="M4 17l4.5-4.5 3 3L15 12l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
}

class OmnichannelWidget extends HTMLElement {
  private readonly key: string
  private readonly api: string
  private token = ''
  private config: WidgetConfig = {
    name: 'Chat',
    greeting: 'Hi! How can we help?',
    color: '#D4441F',
    suggestions: [],
    askFirst: false,
    countVisits: true,
  }
  private messages: WidgetMessage[] = []
  /** Messages shown before the server has stored them; previews are local object URLs. */
  private pending: { id: string; content: string; previews: string[] }[] = []
  private open = false
  private unread = 0
  private seenCount = 0
  private typingSince = 0
  /** "team" once a teammate handles the chat: no instant-reply promise and no typing dots. */
  private mode: 'ai' | 'team' = 'ai'
  private given: { name: string; reach: string } | null = null
  /** A returning customer, from the session: welcomed by name, and not asked for an email that's on file. */
  private known: WidgetSession['known']
  /** A one-time code the chat waits for: where it went and when another can go; what they've typed so far. */
  private code: { to: string; resendAt: number } | null = null
  private codeTyped = ''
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
      if (this.config.countVisits !== false) void this.countVisit()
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
    const session = (await res.json()) as WidgetSession
    this.token = session.token
    this.known = session.known
    try {
      localStorage.setItem(this.storageKey, this.token)
    } catch {}
  }

  /**
   * Counts this page for the shop's "chatted vs didn't" numbers (anonymous: the id this browser keeps). On Shopify it
   * also puts that id on the cart, so the order it becomes is linked, and notes whether the cart has anything in it.
   * WooCommerce's "order received" page reports its order (the server checks it with the store), and any other site
   * can report one with `omnichannel.purchase(order, total)` on its thank-you page.
   */
  private async countVisit() {
    const visitorId = this.token.split('.')[0] ?? ''
    const post = (path: string, body: object) =>
      fetch(`${this.api}/api/widget/${this.key}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
        body: JSON.stringify(body),
      }).catch(() => undefined)
    let cart = false
    const shopify = (window as unknown as { Shopify?: unknown }).Shopify
    if (shopify) {
      try {
        const now = (await (await fetch('/cart.js')).json()) as {
          item_count?: number
          attributes?: Record<string, string>
        }
        cart = (now.item_count ?? 0) > 0
        if (now.attributes?._omni_visitor !== visitorId)
          await fetch('/cart/update.js', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ attributes: { _omni_visitor: visitorId } }),
          })
      } catch {}
    }
    void post('visit', { cart })
    const received = /\/order-received\/(\d+)/.exec(location.pathname)
    const orderKey = new URLSearchParams(location.search).get('key')
    if (received?.[1] && orderKey) void post('purchase', { source: 'woocommerce', order: received[1], key: orderKey })
    ;(window as unknown as { omnichannel?: object }).omnichannel = {
      purchase: (order: string | number, total?: number) =>
        post('purchase', { source: 'site', order: String(order), total }),
    }
  }

  private async poll() {
    clearTimeout(this.timer)
    try {
      // The page they're on, so a reply emailed after they leave links back to it.
      const res = await fetch(`${this.api}/api/widget/${this.key}/messages`, {
        headers: { Authorization: `Bearer ${this.token}`, 'X-Omni-Page': location.href.slice(0, 500) },
      })
      if (res.ok) {
        this.setMode(res.headers.get('X-Chat-Mode') === 'team' ? 'team' : 'ai')
        const to = res.headers.get('X-Code-Sent-To')
        const resendAt = Date.parse(res.headers.get('X-Code-Resend-At') ?? '')
        const code = to ? { to: decodeURIComponent(to), resendAt: Number.isNaN(resendAt) ? 0 : resendAt } : null
        const codeChanged = JSON.stringify(code) !== JSON.stringify(this.code)
        this.code = code
        if (codeChanged && !code) this.codeTyped = ''
        this.receive((await res.json()) as WidgetMessage[], codeChanged)
      }
    } catch {}
    this.timer = setTimeout(() => void this.poll(), this.open ? OPEN_POLL_MS : CLOSED_POLL_MS)
  }

  private setMode(mode: 'ai' | 'team') {
    if (mode === this.mode) return
    this.mode = mode
    if (mode === 'team') this.typingSince = 0
    const subtitle = this.root.querySelector('.subtitle')
    if (subtitle) subtitle.textContent = mode === 'ai' ? t.fastReply : t.teamReply
    this.renderMessages()
  }

  private receive(next: WidgetMessage[], redraw = false) {
    const businessCount = (list: WidgetMessage[]) => list.filter((m) => m.from === 'business').length
    const newBusiness = businessCount(next) - businessCount(this.messages)
    // A card that moved on (answered here or in another tab) is drawn again too.
    const cardsOf = (list: WidgetMessage[]) => JSON.stringify(list.map((m) => m.artifact?.steps.length ?? 0))
    const changed = next.length !== this.messages.length || cardsOf(next) !== cardsOf(this.messages)
    this.messages = next
    // Drop optimistic copies once the server has stored them.
    const key = (content: string, files: number) => `${files}:${content}`
    const stored = new Set(next.filter((m) => m.from === 'visitor').map((m) => key(m.content, m.attachments.length)))
    this.pending = this.pending.filter((p) => {
      const done = stored.has(key(p.content, p.previews.length))
      if (done) for (const url of p.previews) URL.revokeObjectURL(url)
      return !done
    })
    if (newBusiness > 0) this.typingSince = 0
    if (!this.open && this.seenCount < businessCount(next)) this.unread = businessCount(next) - this.seenCount
    if (this.open) this.seenCount = businessCount(next)
    if (changed || redraw || newBusiness > 0) this.renderMessages()
    this.renderBadge()
  }

  private async send(text: string, files: File[] = []) {
    const id = `local-${Date.now()}`
    const previews = files.map((f) => URL.createObjectURL(f))
    this.pending.push({ id, content: text, previews })
    // Only the AI answers in seconds; a teammate's reply should not be promised with typing dots.
    if (this.mode === 'ai') this.typingSince = Date.now()
    this.renderMessages()
    const fail = (message: string) => {
      for (const url of previews) URL.revokeObjectURL(url)
      this.pending = this.pending.filter((p) => p.id !== id)
      this.typingSince = 0
      this.renderMessages()
      this.showError(message)
    }

    const images: string[] = []
    for (const file of files) {
      const body = new FormData()
      body.append('file', file)
      const res = await fetch(`${this.api}/api/widget/${this.key}/uploads`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}` },
        body,
      }).catch(() => null)
      if (!res?.ok) {
        const reason = (await res?.json().catch(() => null)) as { error?: string } | null
        return fail(reason?.error ?? t.photoFailed)
      }
      images.push(((await res.json()) as { path: string }).path)
    }

    const res = await fetch(`${this.api}/api/widget/${this.key}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
      // Sent with their messages until the chat starts on the server, which keeps them on the customer.
      body: JSON.stringify({ text, images, ...(this.started ? {} : { visitor: this.details ?? undefined }) }),
    }).catch(() => null)
    if (!res?.ok) {
      return fail(res?.status === 429 ? t.tooFast : t.messageFailed)
    }
    setTimeout(() => void this.poll(), 600)
  }

  /** Photos are sent as soon as they are picked, each batch as one message. */
  private sendPhotos(list: FileList | File[]) {
    const files = [...list]
    const ok = files.filter((f) => IMAGE_TYPES.includes(f.type) && f.size <= MAX_IMAGE_BYTES)
    if (ok.length < files.length) this.showError(t.photoRules)
    if (ok.length > MAX_IMAGES) this.showError(t.tooManyPhotos(MAX_IMAGES))
    if (ok.length > 0) void this.send('', ok.slice(0, MAX_IMAGES))
  }

  private toggle(force?: boolean) {
    this.open = force ?? !this.open
    const panel = this.$('.panel')
    panel.hidden = !this.open
    const launcher = this.$('.launcher')
    launcher.setAttribute('aria-expanded', String(this.open))
    launcher.setAttribute('aria-label', this.open ? t.closeChat : t.openChat)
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
      <section class="panel" role="dialog" aria-label="${t.chat}" lang="${lang}" dir="${RTL.has(lang) ? 'rtl' : 'ltr'}" hidden>
        <header>
          <div class="avatar" aria-hidden="true"></div>
          <div class="heading">
            <div class="title"></div>
            <div class="subtitle">${t.fastReply}</div>
          </div>
          <button class="icon close" aria-label="${t.closeChat}">${icons.close}</button>
        </header>
        <ol class="messages" aria-live="polite"></ol>
        <div class="error" role="alert" hidden></div>
        <form>
          <button class="icon attach" type="button" aria-label="${t.sendPhoto}">${icons.photo}</button>
          <input class="file" type="file" accept="${IMAGE_TYPES.join(',')}" multiple hidden>
          <textarea rows="1" maxlength="2000" placeholder="${t.placeholder}" aria-label="${t.message}"></textarea>
          <button class="icon send" type="submit" aria-label="${t.send}">${icons.send}</button>
        </form>
        <footer>Powered by <a href="https://github.com/adarshaacharya/omnichannel" target="_blank" rel="noopener">Omnichannel</a></footer>
      </section>
      <button class="launcher" aria-label="${t.openChat}" aria-expanded="false"><span class="icon-chat">${icons.chat}</span><span class="icon-close">${icons.close}</span><span class="badge" hidden></span></button>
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
    const fileInput = this.$('.file') as HTMLInputElement
    this.$('.attach').addEventListener('click', () => fileInput.click())
    fileInput.addEventListener('change', () => {
      if (fileInput.files) this.sendPhotos(fileInput.files)
      fileInput.value = ''
    })
    input.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
      if (files.length === 0) return
      e.preventDefault()
      this.sendPhotos(files)
    })
    input.addEventListener('input', () => {
      input.style.height = ''
      input.style.height = `${Math.min(input.scrollHeight, 120)}px`
    })
  }

  private bubble(
    from: 'visitor' | 'business',
    text: string,
    extraClass = '',
    images: string[] = [],
    files: SentFile[] = [],
  ) {
    const li = document.createElement('li')
    li.className = `msg ${from} ${extraClass}`.trim()
    if (images.length === 0 && files.length === 0) {
      li.textContent = text
      return li
    }
    li.classList.add('has-media')
    if (files.length) li.append(this.fileList(files))
    if (images.length === 0) {
      if (text) li.append(Object.assign(document.createElement('div'), { className: 'caption', textContent: text }))
      return li
    }
    const grid = document.createElement('div')
    grid.className = `photos${images.length > 1 ? ' many' : ''}`
    for (const src of images) {
      const link = document.createElement('a')
      link.href = src
      link.target = '_blank'
      link.rel = 'noopener'
      const img = document.createElement('img')
      img.src = src
      img.alt = ''
      img.loading = 'lazy'
      img.addEventListener('load', () => this.scrollToEnd(), { once: true })
      link.append(img)
      grid.append(link)
    }
    li.append(grid)
    if (text) {
      const caption = document.createElement('div')
      caption.className = 'caption'
      caption.textContent = text
      li.append(caption)
    }
    return li
  }

  /** Audio and video play in place; a document is a link with its name. */
  private fileList(files: SentFile[]) {
    const box = document.createElement('div')
    box.className = 'files'
    for (const f of files) {
      if (f.type === 'audio' || f.type === 'video') {
        const player = document.createElement(f.type)
        player.controls = true
        player.preload = 'metadata'
        player.src = f.url
        box.append(player)
        continue
      }
      const link = document.createElement('a')
      link.className = 'file'
      link.href = f.url
      link.target = '_blank'
      link.rel = 'noopener'
      link.textContent = `📄 ${f.name ?? t.file}`
      box.append(link)
    }
    return box
  }

  /** Server paths ("/uploads/…") resolved against the inbox server, since the widget runs on another site. Photos
   * sent as product cards are drawn as cards instead. */
  private fileUrls(m: WidgetMessage) {
    return m.attachments
      .filter((a) => a.url && !a.card && (a.type === 'image' || a.type === 'sticker'))
      .map((a) => `${this.api}${a.url}`)
  }

  /** An answer to an artifact card that didn't go through, shown on the card until the next tap. */
  private artifactError: { runId: string; message: string } | null = null

  /**
   * An artifact the shop sent: one card the visitor taps through, filled in step by step. The step waiting for them
   * shows its choices (or a box to type in); each tap goes to the server, which runs the next steps with no AI.
   */
  private artifact(card: ArtifactCard) {
    const el = document.createElement('section')
    el.className = 'artifact'
    el.setAttribute('aria-label', card.title)
    const head = Object.assign(document.createElement('header'), { className: 'artifact-head' })
    head.append(Object.assign(document.createElement('b'), { textContent: card.title }))
    if (card.orderNumber)
      head.append(
        Object.assign(document.createElement('span'), {
          className: 'artifact-order',
          textContent: `#${card.orderNumber}`,
        }),
      )
    el.append(head)
    const list = document.createElement('ol')
    // A step with nothing to show (handing back to the AI) leaves no line.
    for (const step of card.steps.filter((s) => s.text || s.compare)) {
      const row = document.createElement('li')
      row.className = `artifact-step ${step.kind}${step.done ? ' done' : ''}${step.ok === false ? ' no' : ''}`
      if (step.kind === 'ask' || step.kind === 'input')
        row.append(Object.assign(document.createElement('span'), { className: 'artifact-q', textContent: step.text }))
      if (step.compare) row.append(this.compareTable(card, step))
      else if (step.kind === 'ask') {
        const chips = Object.assign(document.createElement('div'), { className: 'artifact-chips' })
        for (const choice of step.choices ?? []) {
          const chip = Object.assign(document.createElement('button'), { type: 'button', textContent: choice.label })
          chip.className = `artifact-chip${step.done && choice.label === step.answer ? ' picked' : ''}`
          chip.disabled = step.done || card.status !== 'open'
          chip.addEventListener('click', () => void this.answerArtifact(card.runId, choice.id))
          chips.append(chip)
        }
        row.append(chips)
      } else if (step.kind === 'input') {
        if (step.done) row.append(Object.assign(document.createElement('b'), { textContent: step.answer ?? '' }))
        else {
          const form = Object.assign(document.createElement('form'), { className: 'artifact-input' })
          const input = Object.assign(document.createElement('input'), {
            type: step.input === 'email' ? 'email' : step.input === 'date' ? 'date' : 'text',
            required: true,
          })
          input.setAttribute('aria-label', step.text)
          const go = Object.assign(document.createElement('button'), { type: 'submit', textContent: '→' })
          go.setAttribute('aria-label', t.send)
          form.append(input, go)
          form.addEventListener('submit', (e) => {
            e.preventDefault()
            if (input.value.trim()) void this.answerArtifact(card.runId, input.value.trim())
          })
          row.append(form)
        }
      } else {
        row.append(
          Object.assign(document.createElement('span'), {
            className: 'artifact-line',
            textContent: `${step.text}${step.kind !== 'show' && step.ok !== false ? ' ✓' : ''}`,
          }),
        )
      }
      if (step.link) {
        const link = Object.assign(document.createElement('a'), {
          className: 'artifact-link',
          href: step.link,
          target: '_blank',
          rel: 'noopener',
          textContent: 'Track it',
        })
        row.append(link)
      }
      list.append(row)
    }
    el.append(list)
    if (this.artifactError?.runId === card.runId)
      el.append(
        Object.assign(document.createElement('p'), {
          className: 'artifact-error',
          textContent: this.artifactError.message,
        }),
      )
    // Handed back to the AI: its reply carries on from the card, so no done line.
    if (card.status === 'done' && !card.continues)
      el.append(
        Object.assign(document.createElement('p'), {
          className: 'artifact-done',
          textContent: `${card.done ?? '✓'} ✓`,
        }),
      )
    return el
  }

  /**
   * Products side by side: a column each (photo, name), each row's label across the card with its cells under it,
   * and a button under each product. Once picked, the others fade.
   */
  private compareTable(card: ArtifactCard, step: ArtifactCard['steps'][number]) {
    const compare = step.compare
    const grid = Object.assign(document.createElement('div'), { className: 'artifact-compare' })
    if (!compare) return grid
    grid.style.gridTemplateColumns = `repeat(${compare.products.length}, minmax(0, 1fr))`
    const faded = (name: string) => (step.done && name !== step.answer ? ' faded' : '')
    const photos = compare.products.some((p) => p.photo)
    const photo = (path: string) => (/^https?:/.test(path) ? path : `${this.api}${path}`)
    for (const p of compare.products) {
      const head = Object.assign(document.createElement('div'), { className: `artifact-product${faded(p.name)}` })
      if (photos)
        head.append(
          p.photo
            ? Object.assign(document.createElement('img'), { src: photo(p.photo), alt: '', loading: 'lazy' })
            : Object.assign(document.createElement('span'), { className: 'artifact-photo' }),
        )
      head.append(Object.assign(document.createElement('b'), { textContent: p.name }))
      grid.append(head)
    }
    compare.rows.forEach((label, r) => {
      grid.append(Object.assign(document.createElement('span'), { className: 'artifact-row', textContent: label }))
      for (const p of compare.products)
        grid.append(
          Object.assign(document.createElement('span'), {
            className: `artifact-cell${faded(p.name)}`,
            textContent: p.cells[r] ?? '',
          }),
        )
    })
    for (const p of compare.products) {
      const picked = step.done && p.name === step.answer
      const button = Object.assign(document.createElement('button'), {
        type: 'button',
        textContent: picked ? '✓' : compare.pick,
      })
      button.className = `artifact-pick${step.done && !picked ? ' faded' : ''}`
      button.setAttribute('aria-label', `${compare.pick}: ${p.name}`)
      button.disabled = step.done || card.status !== 'open'
      button.addEventListener('click', () => void this.answerArtifact(card.runId, p.id))
      grid.append(button)
    }
    return grid
  }

  private async answerArtifact(runId: string, answer: string) {
    const res = await fetch(`${this.api}/api/widget/${this.key}/artifacts/${runId}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ answer }),
    }).catch(() => null)
    const body = res
      ? ((await res.json().catch(() => null)) as (ArtifactCard & { error?: string; card?: ArtifactCard }) | null)
      : null
    const card = res?.ok ? body : body?.card
    this.artifactError = res?.ok ? null : { runId, message: body?.error ?? t.messageFailed }
    if (card) this.messages = this.messages.map((m) => (m.artifact?.runId === runId ? { ...m, artifact: card } : m))
    this.renderMessages()
  }

  /**
   * Product cards the shop sent: photo, name, price, what's in stock, why it was picked, and a button that opens the
   * product's page or says they want to order it.
   */
  private cards(m: WidgetMessage) {
    const cards = m.attachments.filter((a) => a.url && a.card)
    if (!cards.length) return null
    const row = document.createElement('div')
    row.className = 'cards'
    for (const { url, card } of cards) {
      if (!card) continue
      const el = document.createElement('div')
      el.className = 'card'
      const img = Object.assign(document.createElement('img'), { src: `${this.api}${url}`, alt: '', loading: 'lazy' })
      img.addEventListener('load', () => this.scrollToEnd(), { once: true })
      const body = document.createElement('div')
      body.className = 'card-body'
      body.append(
        Object.assign(document.createElement('b'), { textContent: card.title }),
        Object.assign(document.createElement('span'), {
          className: 'card-price',
          textContent: [card.price, card.stock].filter(Boolean).join(' · '),
        }),
      )
      if (card.why)
        body.append(Object.assign(document.createElement('span'), { className: 'card-why', textContent: card.why }))
      const button = card.link
        ? Object.assign(document.createElement('a'), { href: card.link, target: '_blank', rel: 'noopener' })
        : Object.assign(document.createElement('button'), { type: 'button' })
      button.className = 'card-button'
      button.textContent = card.button
      if (!card.link) button.addEventListener('click', () => void this.send(`${card.button}: ${card.title}`))
      body.append(button)
      el.append(img, body)
      row.append(el)
    }
    return row
  }

  /** Documents, audio and video the shop sent, with their full addresses. */
  private sentFiles(m: WidgetMessage): SentFile[] {
    return m.attachments
      .filter((a) => a.url && (a.type === 'audio' || a.type === 'video' || a.type === 'document'))
      .map((a) => ({ type: a.type, url: `${this.api}${a.url}`, name: a.name }))
  }

  /** The chat has a message from them on the server, so the shop has their details. */
  private get started() {
    return this.messages.some((m) => m.from === 'visitor')
  }

  /** What they gave in the ask-first form, kept in this browser. */
  private get details(): { name: string; reach: string } | null {
    try {
      return this.given ?? JSON.parse(localStorage.getItem(`${this.storageKey}:details`) ?? 'null')
    } catch {
      return this.given
    }
  }

  /** The shop asks who they are before the chat; not again once they've written. */
  private get asking() {
    // Older servers don't send askFirst.
    return this.config.askFirst === true && !this.started && !this.details
  }

  private renderMessages() {
    this.$('.panel').classList.toggle('asking', this.asking)
    const list = this.$('.messages')
    if (this.asking) {
      list.replaceChildren(this.bubble('business', this.greeting), this.detailsAsk())
      return
    }
    list.replaceChildren(
      this.bubble('business', this.greeting),
      ...this.messages.flatMap((m) => {
        // A card whose artifact was deleted leaves nothing to show.
        if (!m.content && !m.attachments.length && !m.artifact) return []
        if (m.artifact) {
          const li = document.createElement('li')
          li.className = 'msg business has-cards'
          li.append(this.artifact(m.artifact))
          return m.content ? [this.bubble(m.from, m.content), li] : [li]
        }
        const cards = this.cards(m)
        const bubble = this.bubble(m.from, m.content, '', this.fileUrls(m), this.sentFiles(m))
        if (!cards) return [bubble]
        const li = document.createElement('li')
        li.className = 'msg business has-cards'
        li.append(cards)
        return m.content ? [li, bubble] : [li]
      }),
      ...this.pending.map((p) => this.bubble('visitor', p.content, 'sending', p.previews)),
    )
    if (this.messages.length === 0 && this.pending.length === 0 && this.config.suggestions.length > 0)
      list.append(this.suggestions())
    // Choices under the last message ("Was this helpful?"): a tap sends the label.
    const last = this.messages.at(-1)
    if (last?.from === 'business' && last.choices?.length && !this.pending.length)
      list.append(this.choiceChips(last.choices))
    if (this.code) list.append(this.codeAsk(this.code))
    // Gave a way to reach them already: no second ask.
    else if (!this.emailAsked && !this.details && this.started) list.append(this.emailAsk())
    if (this.typingSince && Date.now() - this.typingSince < TYPING_TIMEOUT_MS) {
      const typing = this.bubble('business', '', 'typing')
      typing.setAttribute('aria-label', t.typing)
      typing.innerHTML = '<span></span><span></span><span></span>'
      list.append(typing)
    }
    this.scrollToEnd()
  }

  /** The shop's greeting, or a welcome back by name for a returning customer. */
  private get greeting() {
    return this.known?.firstName ? t.welcomeBack(this.known.firstName) : this.config.greeting
  }

  private get emailAsked() {
    if (this.known?.hasEmail) return true
    try {
      return localStorage.getItem(`${this.storageKey}:email`) !== null
    } catch {
      return true
    }
  }

  private doneAsking(value: string) {
    try {
      localStorage.setItem(`${this.storageKey}:email`, value)
    } catch {}
    this.renderMessages()
  }

  /**
   * A box for the one-time code the shop sent (by WhatsApp or email): six digits, pasted or typed, sent as their
   * message once complete, where the server checks it. Resend asks for another, after a short wait.
   */
  private codeAsk(code: { to: string; resendAt: number }) {
    const li = document.createElement('li')
    li.className = 'code-ask'
    li.innerHTML = `
      <form>
        <label for="omni-code">${t.codeAsk(code.to)}</label>
        <input id="omni-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="••••••">
        <button type="button" class="resend"></button>
      </form>`
    const input = li.querySelector('input') as HTMLInputElement
    input.value = this.codeTyped
    const submit = () => {
      const digits = input.value.replace(/\D/g, '')
      if (digits.length !== 6) return
      this.codeTyped = ''
      this.code = null
      void this.send(digits)
    }
    input.addEventListener('input', () => {
      this.codeTyped = input.value
      submit()
    })
    ;(li.querySelector('form') as HTMLFormElement).addEventListener('submit', (e) => {
      e.preventDefault()
      submit()
    })
    const resend = li.querySelector('.resend') as HTMLButtonElement
    const tick = () => {
      const wait = Math.ceil((code.resendAt - Date.now()) / 1000)
      resend.disabled = wait > 0
      resend.textContent = wait > 0 ? t.resendIn(wait) : t.resend
      // Stops once the box is drawn again (a new one counts on its own).
      if (wait > 0) setTimeout(() => li.isConnected && tick(), 1000)
    }
    tick()
    resend.addEventListener('click', async () => {
      resend.disabled = true
      const res = await fetch(`${this.api}/api/widget/${this.key}/code/resend`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}` },
      }).catch(() => null)
      if (!res?.ok) {
        const body = (await res?.json().catch(() => null)) as { error?: string } | null
        this.showError(body?.error ?? t.codeFailed)
        resend.disabled = false
        return
      }
      void this.poll()
    })
    return li
  }

  /** Asked once, after their first message: an email so a reply still reaches them after they leave. */
  private emailAsk() {
    const li = document.createElement('li')
    li.className = 'email-ask'
    li.innerHTML = `
      <form>
        <label for="omni-email">${t.emailAsk}</label>
        <div class="row">
          <input id="omni-email" type="email" required maxlength="200" placeholder="you@example.com" autocomplete="email">
          <button type="submit">${t.save}</button>
        </div>
        <button type="button" class="skip">${t.noThanks}</button>
      </form>`
    const form = li.querySelector('form') as HTMLFormElement
    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      const email = (li.querySelector('input') as HTMLInputElement).value.trim()
      const res = await fetch(`${this.api}/api/widget/${this.key}/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
        body: JSON.stringify({ email }),
      }).catch(() => null)
      if (!res?.ok) return this.showError(t.emailFailed)
      this.doneAsking('saved')
    })
    ;(li.querySelector('.skip') as HTMLButtonElement).addEventListener('click', () => this.doneAsking('skipped'))
    return li
  }

  /** Before the chat, when the shop asks: their name and a phone number or email, in one form. */
  private detailsAsk() {
    const li = document.createElement('li')
    li.className = 'details'
    li.innerHTML = `
      <form novalidate>
        <span>${t.detailsAsk}</span>
        <input name="name" required maxlength="80" autocomplete="name" aria-label="${t.yourName}" placeholder="${t.yourName}">
        <input name="reach" required maxlength="200" autocomplete="email" aria-label="${t.phoneOrEmail}" placeholder="${t.phoneOrEmail}">
        <button type="submit">${t.startChat}</button>
      </form>`
    const form = li.querySelector('form') as HTMLFormElement
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      const value = (field: string) => (form.elements.namedItem(field) as HTMLInputElement).value.trim()
      const name = value('name')
      const reach = value('reach')
      const looksRight = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reach) || reach.replace(/\D/g, '').length >= 7
      if (!name || !looksRight) return this.showError(t.reachWrong)
      // Also kept in memory, for browsers that keep nothing.
      this.given = { name, reach }
      try {
        localStorage.setItem(`${this.storageKey}:details`, JSON.stringify(this.given))
      } catch {}
      this.renderMessages()
      ;(this.$('textarea') as HTMLTextAreaElement).focus()
    })
    return li
  }

  /** Choices the shop's message offers, as chips; gone once the visitor answers. */
  private choiceChips(choices: { id: string; label: string }[]) {
    const li = document.createElement('li')
    li.className = 'suggestions'
    for (const c of choices) {
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.textContent = c.label
      chip.addEventListener('click', () => void this.send(c.label))
      li.append(chip)
    }
    return li
  }

  /** Questions a new visitor can tap instead of typing; gone once the chat starts. */
  private suggestions() {
    const li = document.createElement('li')
    li.className = 'suggestions'
    for (const text of this.config.suggestions) {
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.textContent = text
      chip.addEventListener('click', () => void this.send(text))
      li.append(chip)
    }
    return li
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
