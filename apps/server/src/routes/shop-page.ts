import {
  and,
  asc,
  type CatalogProduct,
  countSalePageOpen,
  countShopPageClick,
  type Db,
  eq,
  getWorkspace,
  inboxes,
  inShop,
  knowledgeInForce,
  knowledgeSources,
  listProducts,
  organizations,
  productReviews,
  reviewSummaries,
  salePageBySlug,
} from '@harbor/db'
import { publicUrl } from '@harbor/env'
import { formatMoney, standardPhone, type WorkspaceSettings } from '@harbor/shared'
import { Hono } from 'hono'
import { html, raw } from 'hono/html'
import { NOT_A_PERSON } from './links.ts'

/**
 * A shop's public page (/s/<shop>): its products with photos, prices and stock, each with its own page, and buy
 * buttons that open a chat, where the AI takes the order. No cart or checkout here: selling stays in chat. The
 * same catalogue feeds the pages' product markup, a sitemap and two product feeds (Google Merchant Center free
 * listings, and OpenAI's ACP format) so search engines and AI shopping agents read real prices and stock.
 * Only shops that switched it on are shown; only active products, never ones the owner hid. Its help page shows
 * only the answers the owner marked public: the rest of what the AI knows stays private.
 */

type Shop = {
  settings: WorkspaceSettings
  slug: string
  products: CatalogProduct[]
  chat: ChatLinks
  help: Help[]
  stars: Map<string, Stars>
}
type Stars = { average: number; count: number }
type Help = { id: string; title: string; content: string }
type ChatLinks = { whatsapp?: string; messenger?: string; widgetKey?: string }

const base = (slug: string) => `${publicUrl}/s/${slug}`
const productUrl = (slug: string, id: string) => `${base(slug)}/p/${id}`
const helpUrl = (slug: string) => `${base(slug)}/help`
const goUrl = (slug: string, id: string) => `${base(slug)}/go/${id}`
const saleUrl = (slug: string, sale: string) => `${base(slug)}/sale/${sale}`
const imageUrl = (path: string) => (path.startsWith('http') ? path : `${publicUrl}${path}`)
const inStock = (p: CatalogProduct) => p.variants.some((v) => v.stock > 0)
const priceText = (p: CatalogProduct) => {
  const prices = p.variants.map((v) => v.price)
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  // On sale: the cheapest option's "was" price, struck through beside it.
  const was = p.variants.find((v) => v.price === low)?.compareAtPrice
  const now = low === high ? formatMoney(low, p.currency) : `From ${formatMoney(low, p.currency)}`
  return was ? html`${now} <s class="was">${formatMoney(was, p.currency)}</s>` : now
}

/** "★ 4.6 (12)": a product's stars from reviews customers gave in chat. */
const starsText = (stars?: Stars) =>
  stars
    ? html`<span class="stars" aria-label="${stars.average.toFixed(1)} out of 5 stars from ${stars.count} ${stars.count === 1 ? 'review' : 'reviews'}">★ ${stars.average.toFixed(1)} <span class="muted">(${stars.count})</span></span>`
    : ''

/** A customer's first name only, for a review shown in public. */
const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] || 'A customer'

/** Where a customer can start a chat: WhatsApp with a ready message, Messenger, or the website chat bubble. */
async function chatLinks(db: Db): Promise<ChatLinks> {
  const rows = await db.select().from(inboxes)
  const live = rows.filter((r) => !(r.config as { disconnectedAt?: string }).disconnectedAt)
  const whatsapp = live.find((r) => r.channel === 'whatsapp')
  // The WhatsApp inbox is named after its number when it's connected.
  const number = whatsapp ? standardPhone(whatsapp.name)?.replace(/\D/g, '') : undefined
  const messenger = live.find((r) => r.channel === 'messenger')
  const widget = live.find((r) => r.channel === 'widget')
  return {
    ...(number ? { whatsapp: number } : {}),
    ...(messenger ? { messenger: messenger.externalAccountId } : {}),
    ...(widget ? { widgetKey: widget.externalAccountId } : {}),
  }
}

/** The shop behind a slug, its page settings and what it shows, or null when the page is off. */
async function loadShop(db: Db, slug: string): Promise<{ shopId: string } | null> {
  const [org] = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.slug, slug))
  return org ? { shopId: org.id } : null
}

async function shopData(db: Db, slug: string): Promise<Shop | null> {
  const settings = await getWorkspace(db)
  if (!settings.shopPage.enabled) return null
  const hidden = new Set(settings.shopPage.hidden)
  const featured = settings.shopPage.featured
  const products = (await listProducts(db))
    .filter((p) => p.active && !hidden.has(p.id) && p.variants.length > 0)
    // The owner's featured products first, in their order; then the newest.
    .sort((a, b) => {
      const fa = featured.indexOf(a.id)
      const fb = featured.indexOf(b.id)
      return (fa === -1 ? 999 : fa) - (fb === -1 ? 999 : fb)
    })
  const help = await db
    .select({ id: knowledgeSources.id, title: knowledgeSources.title, content: knowledgeSources.content })
    .from(knowledgeSources)
    .where(and(eq(knowledgeSources.public, true), knowledgeInForce))
    .orderBy(asc(knowledgeSources.title))
  return { settings, slug, products, chat: await chatLinks(db), help, stars: await reviewSummaries(db) }
}

/** A message the customer sends to start an order, in plain words. */
const orderText = (shop: Shop, p: CatalogProduct) => `Hi ${shop.settings.name}, I’d like the ${p.name}.`

function buyButtons(shop: Shop, p: CatalogProduct, text = orderText(shop, p)) {
  const { whatsapp, messenger, widgetKey } = shop.chat
  return html`<div class="buy">
    ${
      whatsapp
        ? html`<a class="btn wa" href="https://wa.me/${whatsapp}?text=${encodeURIComponent(text)}"
          >Order on WhatsApp</a
        >`
        : ''
    }
    ${messenger ? html`<a class="btn" href="https://m.me/${messenger}">Message on Messenger</a>` : ''}
    ${widgetKey && !whatsapp && !messenger ? html`<p class="muted">Tap the chat bubble to order.</p>` : ''}
    ${!whatsapp && !messenger && !widgetKey ? html`<p class="muted">Message the shop to order.</p>` : ''}
  </div>`
}

/** Ways to ask the shop something the help page didn't answer. */
function askButtons(shop: Shop) {
  const { whatsapp, messenger, widgetKey } = shop.chat
  if (!whatsapp && !messenger) return widgetKey ? html`<p class="muted">Tap the chat bubble to ask.</p>` : ''
  return html`<div class="buy">
    ${
      whatsapp
        ? html`<a class="btn wa" href="https://wa.me/${whatsapp}?text=${encodeURIComponent(`Hi ${shop.settings.name}, I have a question.`)}"
          >Ask on WhatsApp</a
        >`
        : ''
    }
    ${messenger ? html`<a class="btn" href="https://m.me/${messenger}">Ask on Messenger</a>` : ''}
  </div>`
}

/** schema.org markup for a product: one Product, or a ProductGroup with a Product per option. */
function productMarkup(shop: Shop, p: CatalogProduct) {
  const url = productUrl(shop.slug, p.id)
  const images = p.images.map(imageUrl)
  const brand = { '@type': 'Brand', name: shop.settings.name }
  const offer = (v: CatalogProduct['variants'][number]) => ({
    '@type': 'Offer',
    price: v.price.toFixed(2),
    priceCurrency: p.currency,
    availability: v.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    url: p.variants.length > 1 ? `${url}?option=${v.id}` : url,
  })
  const stars = shop.stars.get(p.id)
  const aggregateRating = stars
    ? { '@type': 'AggregateRating', ratingValue: stars.average.toFixed(1), reviewCount: stars.count }
    : undefined
  const single = p.variants.length === 1 && p.variants[0]
  const data = single
    ? {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: p.name,
        description: p.description ?? undefined,
        image: images,
        sku: single.sku ?? single.id,
        brand,
        url,
        aggregateRating,
        offers: offer(single),
      }
    : {
        '@context': 'https://schema.org',
        '@type': 'ProductGroup',
        name: p.name,
        description: p.description ?? undefined,
        image: images,
        brand,
        url,
        aggregateRating,
        productGroupID: p.id,
        hasVariant: p.variants.map((v) => ({
          '@type': 'Product',
          name: `${p.name} (${v.label})`,
          sku: v.sku ?? v.id,
          image: images,
          offers: offer(v),
        })),
      }
  // Escaped so a product name can never close the script tag.
  return raw(`<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`)
}

function layout(
  shop: Shop,
  opts: { title: string; description: string; image?: string; url: string; head?: unknown; body: unknown },
) {
  const { settings } = shop
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${opts.title}</title>
        <meta name="description" content="${opts.description}" />
        <link rel="canonical" href="${opts.url}" />
        <meta property="og:type" content="website" />
        <meta property="og:title" content="${opts.title}" />
        <meta property="og:description" content="${opts.description}" />
        <meta property="og:url" content="${opts.url}" />
        ${opts.image ? html`<meta property="og:image" content="${opts.image}" />` : ''}
        <style>
          :root { color-scheme: light; --fg:#171717; --muted:#6b6b6b; --line:#ececec; --bg:#fafaf9; --accent:#171717; }
          * { box-sizing: border-box; }
          body { margin:0; font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; color:var(--fg); background:var(--bg); }
          a { color:inherit; text-decoration:none; }
          .wrap { max-width:1040px; margin:0 auto; padding:24px 16px 64px; }
          header.shop { display:flex; align-items:center; gap:12px; margin-bottom:8px; }
          header.shop img { width:44px; height:44px; border-radius:12px; object-fit:cover; border:1px solid var(--line); background:#fff; }
          header.shop h1 { font-size:20px; margin:0; letter-spacing:-0.01em; }
          .intro { color:var(--muted); margin:0 0 20px; max-width:640px; }
          .links { display:grid; gap:8px; max-width:480px; margin:0 0 24px; }
          .links a { display:block; text-align:center; background:#fff; border:1px solid var(--line); border-radius:12px; padding:12px 16px; font-weight:600; }
          .sale h2 { font-size:22px; margin:8px 0 4px; letter-spacing:-0.01em; }
          .sale .code { display:inline-block; border:1px dashed var(--fg); border-radius:10px; padding:6px 12px; font-weight:600; margin:0 0 20px; }
          .sale .items { display:grid; gap:12px; max-width:640px; }
          .sale .item { background:#fff; border:1px solid var(--line); border-radius:14px; overflow:hidden; display:grid; grid-template-columns:120px 1fr; gap:12px; }
          .sale .item img { width:120px; height:120px; object-fit:cover; background:#f2f2f0; display:block; }
          .sale .item .tx { padding:10px 12px 12px 0; display:grid; gap:6px; align-content:start; }
          .sale .item .btn { padding:9px 12px; }
          .was { color:var(--muted); font-weight:400; margin-left:4px; }
          .stars { font-size:13px; font-variant-numeric:tabular-nums; }
          .reviews { display:grid; gap:10px; max-width:640px; margin:28px 0 0; }
          .reviews h2 { font-size:16px; margin:0; }
          .review { background:#fff; border:1px solid var(--line); border-radius:12px; padding:10px 14px; display:grid; gap:4px; }
          .chips { display:flex; gap:6px; flex-wrap:wrap; margin:0 0 20px; }
          .chips a { border:1px solid var(--line); border-radius:999px; padding:5px 12px; font-size:13px; color:var(--muted); background:#fff; }
          .chips a.on { background:var(--fg); color:#fff; border-color:var(--fg); }
          .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(170px,1fr)); gap:14px; }
          .card { background:#fff; border:1px solid var(--line); border-radius:14px; overflow:hidden; display:flex; flex-direction:column; }
          .card .ph { aspect-ratio:1; background:#f2f2f0; display:block; overflow:hidden; flex:none; }
          .card .ph img { width:100%; height:100%; object-fit:cover; display:block; }
          .card .tx { padding:10px 12px 12px; display:grid; gap:2px; }
          .card .nm { font-weight:600; font-size:14px; line-height:1.3; }
          .price { font-variant-numeric:tabular-nums; }
          .muted { color:var(--muted); font-size:13px; }
          .out { color:#a12a2a; font-size:12px; }
          .back { display:inline-block; color:var(--muted); font-size:13px; margin-bottom:16px; }
          .product { display:grid; gap:24px; grid-template-columns:1fr; }
          @media (min-width:760px) { .product { grid-template-columns:1.1fr 1fr; } }
          .gallery { display:flex; gap:8px; overflow-x:auto; scroll-snap-type:x mandatory; border-radius:14px; }
          .gallery img { width:100%; flex:0 0 100%; aspect-ratio:1; object-fit:cover; border-radius:14px; scroll-snap-align:start; background:#f2f2f0; }
          .product h1 { font-size:24px; margin:0 0 4px; letter-spacing:-0.01em; }
          .product .price { font-size:18px; font-weight:600; margin:0 0 12px; }
          .desc { white-space:pre-line; color:#333; margin:0 0 16px; }
          .opts { list-style:none; padding:0; margin:0 0 20px; display:flex; flex-wrap:wrap; gap:6px; }
          .opts li { border:1px solid var(--line); border-radius:10px; padding:6px 10px; font-size:13px; background:#fff; }
          .opts li.sold { color:var(--muted); text-decoration:line-through; }
          .buy { display:grid; gap:8px; max-width:360px; }
          .btn { display:block; text-align:center; border-radius:12px; padding:13px 16px; font-weight:600; border:1px solid var(--line); background:#fff; }
          .btn.wa { background:#25D366; border-color:#25D366; color:#fff; }
          header.shop .help { margin-left:auto; color:var(--muted); font-size:14px; }
          .faq { display:grid; gap:8px; max-width:720px; margin:0 0 28px; }
          .faq details { background:#fff; border:1px solid var(--line); border-radius:12px; padding:12px 16px; }
          .faq summary { font-weight:600; cursor:pointer; }
          .faq .desc { margin:10px 0 0; }
          footer { margin-top:40px; color:var(--muted); font-size:12px; }
        </style>
        ${opts.head ?? ''}
      </head>
      <body>
        <div class="wrap">
          <header class="shop">
            ${settings.logo ? html`<img src="${settings.logo}" alt="" />` : ''}
            <h1>${settings.shopPage.enabled ? html`<a href="${base(shop.slug)}">${settings.name}</a>` : settings.name}</h1>
            ${shop.help.length ? html`<a class="help" href="${helpUrl(shop.slug)}">Help</a>` : ''}
          </header>
          ${opts.body}
          <footer>Order by message: tap a button and the shop replies in your chat.</footer>
        </div>
        ${
          shop.chat.widgetKey
            ? html`<script src="${publicUrl}/widget.js" data-key="${shop.chat.widgetKey}" async></script>`
            : ''
        }
      </body>
    </html>`
}

function productCard(shop: Shop, p: CatalogProduct) {
  const cover = p.images[0]
  return html`<a class="card" href="${productUrl(shop.slug, p.id)}">
    <span class="ph">${cover ? html`<img src="${cover}" alt="${p.name}" loading="lazy" />` : ''}</span>
    <span class="tx">
      <span class="nm">${p.name}</span>
      <span class="price">${priceText(p)}</span>
      ${starsText(shop.stars.get(p.id))}
      ${inStock(p) ? '' : html`<span class="out">Sold out</span>`}
    </span>
  </a>`
}

const notOn = () =>
  html`<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="robots" content="noindex" /><title>Shop not found</title></head><body style="font:15px system-ui,sans-serif;padding:40px 16px;text-align:center;color:#555">This shop page isn’t available.</body></html>`

/** One TSV cell: no tabs or line breaks inside. */
const cell = (v: string | number | null | undefined) =>
  String(v ?? '')
    .replace(/[\t\r\n]+/g, ' ')
    .trim()

export function shopPageRoutes({ db }: { db: Db }) {
  const app = new Hono()

  /** Runs `fn` in the shop behind the slug, or answers that the page isn't on. */
  const withShop = async <T>(slug: string, fn: (shop: Shop) => Promise<T>): Promise<T | null> => {
    const found = await loadShop(db, slug)
    if (!found) return null
    return inShop(found.shopId, async () => {
      const shop = await shopData(db, slug)
      return shop ? fn(shop) : null
    })
  }

  app.get('/:slug', async (c) => {
    const slug = c.req.param('slug')
    const category = c.req.query('c')
    const page = await withShop(slug, async (shop) => {
      const categories = [...new Set(shop.products.map((p) => p.category).filter((x): x is string => Boolean(x)))]
      const shown = category ? shop.products.filter((p) => p.category === category) : shop.products
      const intro = shop.settings.shopPage.intro
      return layout(shop, {
        title: shop.settings.name,
        description: intro || `Shop ${shop.settings.name}: browse and order by message.`,
        image: shop.products[0]?.images[0] ? imageUrl(shop.products[0].images[0]) : undefined,
        url: base(slug),
        body: html`${intro ? html`<p class="intro">${intro}</p>` : ''}
          ${
            shop.settings.shopPage.links.length
              ? html`<nav class="links" aria-label="Links">
                ${shop.settings.shopPage.links.map(
                  (l) => html`<a href="${goUrl(slug, l.id)}" rel="noopener">${l.label}</a>`,
                )}
              </nav>`
              : ''
          }
          ${
            categories.length > 1
              ? html`<nav class="chips" aria-label="Categories">
                <a href="${base(slug)}" class="${category ? '' : 'on'}">All</a>
                ${categories.map(
                  (cat) =>
                    html`<a href="${base(slug)}?c=${encodeURIComponent(cat)}" class="${cat === category ? 'on' : ''}"
                      >${cat}</a
                    >`,
                )}
              </nav>`
              : ''
          }
          ${
            shown.length
              ? html`<section class="grid">${shown.map((p) => productCard(shop, p))}</section>`
              : html`<p class="muted">Nothing here yet.</p>`
          }`,
      })
    })
    return page ? c.html(page) : c.html(notOn(), 404)
  })

  app.get('/:slug/p/:id', async (c) => {
    const slug = c.req.param('slug')
    const id = c.req.param('id')
    const page = await withShop(slug, async (shop) => {
      const p = shop.products.find((x) => x.id === id)
      if (!p) return null
      const url = productUrl(slug, p.id)
      // Reviews with words, newest first; stars alone count toward the average only.
      const said = (await productReviews(db, p.id, 20)).items.filter((r) => r.text).slice(0, 5)
      return layout(shop, {
        title: `${p.name} · ${shop.settings.name}`,
        description: (p.description ?? `${p.name} from ${shop.settings.name}`).slice(0, 160),
        image: p.images[0] ? imageUrl(p.images[0]) : undefined,
        url,
        head: productMarkup(shop, p),
        body: html`<a class="back" href="${base(slug)}">← All products</a>
          <article class="product">
            <div class="gallery">${p.images.map((img) => html`<img src="${img}" alt="${p.name}" />`)}</div>
            <div>
              <h1>${p.name}</h1>
              <p class="price">${priceText(p)}</p>
              ${shop.stars.get(p.id) ? html`<p>${starsText(shop.stars.get(p.id))}</p>` : ''}
              ${p.description ? html`<p class="desc">${p.description}</p>` : ''}
              ${
                p.variants.length > 1 || p.variants[0]?.label !== 'Default'
                  ? html`<ul class="opts">
                    ${p.variants.map(
                      (v) =>
                        html`<li class="${v.stock > 0 ? '' : 'sold'}">
                          ${v.label}${p.variants.some((o) => o.price !== v.price) ? ` · ${formatMoney(v.price, p.currency)}` : ''}${v.compareAtPrice ? html` <s class="was">${formatMoney(v.compareAtPrice, p.currency)}</s>` : ''}
                        </li>`,
                    )}
                  </ul>`
                  : ''
              }
              ${inStock(p) ? buyButtons(shop, p) : html`<p class="out">Sold out for now. Message the shop to hear when it’s back.</p>${buyButtons(shop, p)}`}
            </div>
          </article>
          ${
            said.length
              ? html`<section class="reviews" aria-label="Reviews">
                <h2>What customers said</h2>
                ${said.map(
                  (r) => html`<div class="review">
                    <span class="stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span>
                    <span>${r.text}</span>
                    <span class="muted">${firstName(r.customer)}</span>
                  </div>`,
                )}
              </section>`
              : ''
          }`,
      })
    })
    return page ? c.html(page) : c.html(notOn(), 404)
  })

  // A sale page: works even when the shop page itself is off, and shows its chosen products whether or not they're
  // hidden from the shop page. After its end it says so.
  app.get('/:slug/sale/:sale', async (c) => {
    const slug = c.req.param('slug')
    const agent = c.req.header('user-agent') ?? ''
    const found = await loadShop(db, slug)
    if (!found) return c.html(notOn(), 404)
    const page = await inShop(found.shopId, async () => {
      const sale = await salePageBySlug(db, c.req.param('sale'))
      if (!sale) return null
      const [settings, all, chat] = await Promise.all([getWorkspace(db), listProducts(db), chatLinks(db)])
      const shop: Shop = { settings, slug, products: [], chat, help: [], stars: new Map() }
      const products = sale.productIds
        .map((id) => all.find((p) => p.id === id))
        .filter((p): p is CatalogProduct => Boolean(p?.active && p.variants.length))
      const ended = Boolean(sale.endsAt && sale.endsAt < new Date())
      if (!ended && agent && !NOT_A_PERSON.test(agent)) await countSalePageOpen(db, sale.id)
      const ask = (p: CatalogProduct) =>
        `Hi ${settings.name}, I’d like the ${p.name} from the ${sale.title}${sale.code ? ` (code ${sale.code})` : ''}.`
      const ends = sale.endsAt
        ? new Intl.DateTimeFormat('en', { day: 'numeric', month: 'long', timeZone: settings.timezone }).format(
            sale.endsAt,
          )
        : null
      const items = products.map(
        (p) => html`<article class="item">
          ${p.images[0] ? html`<img src="${p.images[0]}" alt="${p.name}" loading="lazy" />` : html`<span></span>`}
          <div class="tx">
            <span class="nm">${p.name}</span>
            <span class="price">${priceText(p)}</span>
            ${inStock(p) ? buyButtons(shop, p, ask(p)) : html`<span class="out">Sold out</span>`}
          </div>
        </article>`,
      )
      return layout(shop, {
        title: `${sale.title} · ${settings.name}`,
        description: (sale.intro || `${sale.title} at ${settings.name}`).slice(0, 160),
        image: products[0]?.images[0] ? imageUrl(products[0].images[0]) : undefined,
        url: saleUrl(slug, sale.slug),
        body: html`<section class="sale">
          <h2>${sale.title}</h2>
          ${
            ended
              ? html`<p class="intro">This sale has ended.</p>`
              : html`${sale.intro ? html`<p class="intro">${sale.intro}</p>` : ''}
                ${ends ? html`<p class="muted">Until ${ends}</p>` : ''}
                ${sale.code ? html`<p class="code">Code ${sale.code}</p>` : ''}
                <div class="items">${items}</div>`
          }
        </section>`,
      })
    })
    if (!page) return c.html(notOn(), 404)
    c.header('Cache-Control', 'no-store')
    return c.html(page)
  })

  // A link on the page: counts the open (not link previews or bots), then goes where the owner pointed it.
  app.get('/:slug/go/:id', async (c) => {
    const agent = c.req.header('user-agent') ?? ''
    const url = await withShop(c.req.param('slug'), async (shop) => {
      const link = shop.settings.shopPage.links.find((l) => l.id === c.req.param('id'))
      if (!link) return null
      if (agent && !NOT_A_PERSON.test(agent)) await countShopPageClick(db, link.id)
      return link.url
    })
    if (!url) return c.html(notOn(), 404)
    c.header('Cache-Control', 'no-store')
    c.header('X-Robots-Tag', 'noindex')
    return c.redirect(url, 302)
  })

  app.get('/:slug/help', async (c) => {
    const slug = c.req.param('slug')
    const page = await withShop(slug, async (shop) => {
      if (!shop.help.length) return null
      return layout(shop, {
        title: `Help · ${shop.settings.name}`,
        description: `Answers from ${shop.settings.name}: ${shop.help.map((h) => h.title).join(', ')}`.slice(0, 160),
        url: helpUrl(slug),
        body: html`<a class="back" href="${base(slug)}">← All products</a>
          <section class="faq">
            ${shop.help.map(
              (h, i) =>
                html`<details id="${h.id}" ${i === 0 ? 'open' : ''}>
                  <summary>${h.title}</summary>
                  <p class="desc">${h.content}</p>
                </details>`,
            )}
          </section>
          ${askButtons(shop)}`,
      })
    })
    return page ? c.html(page) : c.html(notOn(), 404)
  })

  app.get('/:slug/sitemap.xml', async (c) => {
    const slug = c.req.param('slug')
    const xml = await withShop(slug, async (shop) => {
      const urls = [
        base(slug),
        ...(shop.help.length ? [helpUrl(slug)] : []),
        ...shop.products.map((p) => productUrl(slug, p.id)),
      ]
      return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
        .map((u) => `  <url><loc>${u}</loc></url>`)
        .join('\n')}\n</urlset>\n`
    })
    if (!xml) return c.notFound()
    return c.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8' })
  })

  // Google Merchant Center free listings: one row per option, grouped by product.
  app.get('/:slug/feed/google.tsv', async (c) => {
    const slug = c.req.param('slug')
    const tsv = await withShop(slug, async (shop) => {
      const head = [
        'id',
        'item_group_id',
        'title',
        'description',
        'link',
        'image_link',
        'availability',
        'price',
        'sale_price',
        'brand',
        'identifier_exists',
      ]
      const rows = shop.products.flatMap((p) =>
        p.variants.map((v) =>
          [
            v.sku ?? v.id,
            p.variants.length > 1 ? p.id : '',
            v.label === 'Default' ? p.name : `${p.name} (${v.label})`,
            p.description ?? p.name,
            productUrl(slug, p.id),
            p.images[0] ? imageUrl(p.images[0]) : '',
            v.stock > 0 ? 'in_stock' : 'out_of_stock',
            // On sale, Google wants the full price as price and what it sells for now as sale_price.
            `${(v.compareAtPrice ?? v.price).toFixed(2)} ${p.currency}`,
            v.compareAtPrice ? `${v.price.toFixed(2)} ${p.currency}` : '',
            shop.settings.name,
            'no',
          ]
            .map(cell)
            .join('\t'),
        ),
      )
      return `${[head.join('\t'), ...rows].join('\n')}\n`
    })
    if (!tsv) return c.notFound()
    return c.body(tsv, 200, { 'Content-Type': 'text/tab-separated-values; charset=utf-8' })
  })

  // OpenAI's Agentic Commerce Protocol product feed (JSONL), for search only: checkout stays in chat.
  app.get('/:slug/feed/acp.jsonl', async (c) => {
    const slug = c.req.param('slug')
    const jsonl = await withShop(slug, async (shop) =>
      shop.products
        .flatMap((p) =>
          p.variants.map((v) =>
            JSON.stringify({
              item_id: v.sku ?? v.id,
              ...(p.variants.length > 1 ? { group_id: p.id, variant_dict: { option: v.label } } : {}),
              title: v.label === 'Default' ? p.name : `${p.name} (${v.label})`,
              description: p.description ?? p.name,
              url: productUrl(slug, p.id),
              brand: shop.settings.name,
              seller_name: shop.settings.name,
              image_url: p.images[0] ? imageUrl(p.images[0]) : undefined,
              availability: v.stock > 0 ? 'in_stock' : 'out_of_stock',
              price: `${v.price.toFixed(2)} ${p.currency}`,
              is_eligible_checkout: false,
            }),
          ),
        )
        .join('\n'),
    )
    if (jsonl === null) return c.notFound()
    return c.body(jsonl ? `${jsonl}\n` : '', 200, { 'Content-Type': 'application/jsonl; charset=utf-8' })
  })

  return app
}

/**
 * Lets search engines and AI search crawlers (ChatGPT's OAI-SearchBot, Perplexity, Google, Bing) read shop pages,
 * and keeps them out of the app, its API and payment pages.
 */
export const robotsTxt = [
  'User-agent: *',
  'Allow: /s/',
  'Disallow: /api/',
  'Disallow: /pay/',
  'Disallow: /mcp',
  '',
].join('\n')
