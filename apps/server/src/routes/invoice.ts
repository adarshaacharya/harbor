import { type Db, getAiSettings, getOrder, getWorkspace, inShop, invoiceOrder, workspaceSettings } from '@harbor/db'
import { formatMoney, type OrderView } from '@harbor/shared'
import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { html } from 'hono/html'

const lineName = (l: OrderView['lines'][number]) =>
  l.variantLabel === 'Default' ? l.productName : `${l.productName} (${l.variantLabel})`

const date = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso))

function page(title: string, body: ReturnType<typeof html>) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${title}</title>
        <style>
          :root { color-scheme: light; --fg:#1a1a1a; --muted:#6b6b6b; --line:#ececec; --bg:#f6f6f4; }
          * { box-sizing: border-box; }
          body { margin:0; font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; color:var(--fg); background:var(--bg);
            display:flex; justify-content:center; padding:32px 16px; }
          .sheet { width:100%; max-width:640px; background:#fff; border:1px solid var(--line); border-radius:16px; padding:32px; }
          header { display:flex; justify-content:space-between; gap:16px; flex-wrap:wrap; margin-bottom:24px; }
          h1 { font-size:22px; margin:0; letter-spacing:-0.01em; }
          .muted { color:var(--muted); }
          .meta { text-align:right; }
          .to { margin-bottom:20px; }
          table { width:100%; border-collapse:collapse; font-variant-numeric:tabular-nums; }
          th { text-align:left; font-weight:500; color:var(--muted); font-size:12px; padding:8px 0; border-bottom:1px solid var(--line); }
          td { padding:8px 0; border-bottom:1px solid var(--line); vertical-align:top; }
          .num { text-align:right; white-space:nowrap; padding-left:12px; }
          .sum td { border:0; padding:4px 0; }
          .total td { font-weight:600; font-size:16px; padding-top:10px; }
          .stamp { display:inline-block; margin-top:16px; border-radius:8px; padding:4px 10px; font-weight:600; font-size:13px; }
          .paid { background:#e8f6ec; color:#17602f; } .due { background:#fdf3e1; color:#7a4b00; }
          .print { margin-top:24px; border:1px solid var(--line); background:#fff; border-radius:10px; padding:10px 16px; font:inherit; cursor:pointer; }
          @media print { body { background:#fff; padding:0; } .sheet { border:0; } .print { display:none; } }
        </style>
      </head>
      <body>
        ${body}
      </body>
    </html>`
}

/**
 * An order's invoice at a private link, for the customer to keep, print or save as a PDF from the browser. The
 * token says which shop it belongs to; the page then reads the order inside that shop. Cancelled orders have none.
 */
export function invoiceRoutes({ db }: { db: Db }) {
  const app = new Hono<{ Variables: { orderId: string } }>()

  app.use(
    '/:token',
    createMiddleware(async (c, next) => {
      const found = await invoiceOrder(db, c.req.param('token') ?? '')
      if (!found)
        return c.html(page('Invoice', html`<main class="sheet"><h1>This invoice does not exist</h1></main>`), 404)
      c.set('orderId', found.id)
      await inShop(found.shopId, () => next())
    }),
  )

  app.get('/:token', async (c) => {
    const order = await getOrder(db, c.get('orderId'))
    if (!order || order.status === 'cancelled') {
      return c.html(page('Invoice', html`<main class="sheet"><h1>This order was cancelled</h1></main>`), 404)
    }
    const shop = await getWorkspace(db)
    const { business } = await getAiSettings(db)
    const [settings] = await db.select({ tax: workspaceSettings.tax }).from(workspaceSettings)
    const tax = settings?.tax ?? null
    const money = (n: number) => formatMoney(n, order.currency)
    const due = Math.max(0, order.total - order.amountPaid)
    const to = [order.customerName ?? order.contact.name, order.phone ?? order.contact.phone, order.address, order.city]
    return c.html(
      page(
        `Invoice #${order.number} · ${shop.name}`,
        html`<main class="sheet">
          <header>
            <div>
              <h1>${shop.name}</h1>
              ${business.location ? html`<div class="muted">${business.location}</div>` : ''}
              ${business.contact ? html`<div class="muted">${business.contact}</div>` : ''}
              ${tax?.number ? html`<div class="muted">${tax.name} no. ${tax.number}</div>` : ''}
            </div>
            <div class="meta">
              <div><strong>Invoice #${order.number}</strong></div>
              <div class="muted">${date(order.confirmedAt ?? order.createdAt, shop.timezone)}</div>
            </div>
          </header>
          <div class="to">
            <div class="muted">Bill to</div>
            ${to.filter(Boolean).map((l) => html`<div>${l}</div>`)}
          </div>
          <table>
            <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead>
            <tbody>
              ${order.lines.map(
                (l) =>
                  html`<tr><td>${lineName(l)}</td><td class="num">${l.quantity}</td><td class="num">${money(l.unitPrice)}</td><td class="num">${money(l.unitPrice * l.quantity)}</td></tr>`,
              )}
            </tbody>
          </table>
          <table>
            <tbody>
              <tr class="sum"><td>Items</td><td class="num">${money(order.subtotal)}</td></tr>
              ${order.discount > 0 ? html`<tr class="sum"><td>Code ${order.discountCode}</td><td class="num">−${money(order.discount)}</td></tr>` : ''}
              ${order.tax > 0 && !order.taxIncluded && tax ? html`<tr class="sum"><td>${tax.name} ${tax.rate}%</td><td class="num">${money(order.tax)}</td></tr>` : ''}
              ${order.deliveryFee > 0 ? html`<tr class="sum"><td>Delivery</td><td class="num">${money(order.deliveryFee)}</td></tr>` : ''}
              <tr class="sum total"><td>Total</td><td class="num">${money(order.total)}</td></tr>
              ${order.tax > 0 && order.taxIncluded && tax ? html`<tr class="sum"><td class="muted">Includes ${tax.name} ${tax.rate}%</td><td class="num muted">${money(order.tax)}</td></tr>` : ''}
              ${order.amountPaid > 0 && due > 0 ? html`<tr class="sum"><td>Paid</td><td class="num">${money(order.amountPaid)}</td></tr>` : ''}
            </tbody>
          </table>
          ${
            due <= 0
              ? html`<span class="stamp paid">Paid</span>`
              : html`<span class="stamp due">${order.paysOnDelivery ? `${money(due)} to pay on delivery` : `${money(due)} to pay`}</span>`
          }
          <div><button class="print" type="button" onclick="window.print()">Print or save as PDF</button></div>
        </main>`,
      ),
    )
  })

  return app
}
