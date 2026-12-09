import { formatMoney, type OrderView } from '@harbor/shared'
import { html } from 'hono/html'

const lineName = (l: OrderView['lines'][number]) =>
  l.variantLabel === 'Default' ? l.productName : `${l.productName} (${l.variantLabel})`

/** What to take off the shelves for these orders, most first: one line per item and size. */
function pickList(orders: OrderView[]) {
  const totals = new Map<string, number>()
  for (const o of orders) for (const l of o.lines) totals.set(lineName(l), (totals.get(lineName(l)) ?? 0) + l.quantity)
  return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

/**
 * A pick list for the shelf, then one packing slip per parcel (each on its own printed page): who it goes to, what
 * goes in it with a box to tick, and the cash the courier collects. Printed from the Orders page.
 */
export function packingPage(shop: string, orders: OrderView[]) {
  const picks = pickList(orders)
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>Packing · ${orders.length} ${orders.length === 1 ? 'order' : 'orders'}</title>
        <style>
          :root { color-scheme: light; --fg:#1a1a1a; --muted:#6b6b6b; --line:#e4e4e4; }
          * { box-sizing: border-box; }
          body { margin:0; font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; color:var(--fg); background:#f6f6f4; padding:24px 16px; }
          .page { max-width:640px; margin:0 auto 16px; background:#fff; border:1px solid var(--line); border-radius:14px; padding:28px; }
          h1 { font-size:20px; margin:0 0 4px; } h2 { font-size:18px; margin:0; }
          .muted { color:var(--muted); }
          table { width:100%; border-collapse:collapse; margin-top:14px; font-variant-numeric:tabular-nums; }
          td, th { padding:7px 0; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
          th { font-weight:500; color:var(--muted); font-size:12px; }
          .num { text-align:right; white-space:nowrap; }
          .box { width:22px; } .box span { display:inline-block; width:14px; height:14px; border:1.5px solid #999; border-radius:3px; }
          .head { display:flex; justify-content:space-between; gap:12px; }
          .track { margin-top:10px; font-size:17px; letter-spacing:0.02em; border:2px dashed var(--line); border-radius:8px; padding:8px 12px; }
          .label { display:inline-block; margin-top:8px; color:inherit; font-size:13px; }
          .to { margin-top:14px; font-size:15px; }
          .cod { margin-top:14px; display:inline-block; border:2px solid var(--fg); border-radius:8px; padding:6px 12px; font-weight:700; font-size:16px; }
          .print { display:block; margin:0 auto 16px; border:1px solid var(--line); background:#fff; border-radius:10px; padding:10px 16px; font:inherit; cursor:pointer; }
          @media print {
            body { background:#fff; padding:0; } .print, .label { display:none; }
            .page { border:0; border-radius:0; margin:0; max-width:none; break-after:page; }
          }
        </style>
      </head>
      <body>
        <button class="print" type="button" onclick="window.print()">Print</button>
        <section class="page" aria-label="Pick list">
          <h1>Pick list</h1>
          <div class="muted">${shop} · ${orders.length} ${orders.length === 1 ? 'parcel' : 'parcels'}</div>
          <table>
            <thead><tr><th class="box"></th><th>Item</th><th class="num">Take</th></tr></thead>
            <tbody>
              ${picks.map(([name, qty]) => html`<tr><td class="box"><span></span></td><td>${name}</td><td class="num">${qty}</td></tr>`)}
            </tbody>
          </table>
        </section>
        ${orders.map((o) => {
          const due = Math.max(0, o.total - o.amountPaid)
          return html`<section class="page" aria-label="Order ${o.number}">
            <div class="head"><h2>#${o.number}</h2><span class="muted">${shop}</span></div>
            ${o.trackingNumber ? html`<div class="track">${o.courier ?? 'Courier'} · <b>${o.trackingNumber}</b></div>` : ''}
            ${o.labelUrl ? html`<a class="label" href="${o.labelUrl}" target="_blank" rel="noreferrer">Print ${o.courier ?? 'the courier'}’s label</a>` : ''}
            <div class="to">
              <strong>${o.customerName ?? o.contact.name ?? 'Customer'}</strong>
              ${(o.phone ?? o.contact.phone) ? html`<div>${o.phone ?? o.contact.phone}</div>` : ''}
              ${o.address ? html`<div>${o.address}</div>` : ''} ${o.city ? html`<div>${o.city}</div>` : ''}
            </div>
            <table>
              <thead><tr><th class="box"></th><th>Item</th><th class="num">Qty</th></tr></thead>
              <tbody>
                ${o.lines.map((l) => html`<tr><td class="box"><span></span></td><td>${lineName(l)}</td><td class="num">${l.quantity}</td></tr>`)}
              </tbody>
            </table>
            ${o.notes ? html`<p class="muted">Note: ${o.notes}</p>` : ''}
            ${due > 0 ? html`<div class="cod">Collect ${formatMoney(due, o.currency)}</div>` : html`<div class="muted" style="margin-top:14px">Paid</div>`}
          </section>`
        })}
      </body>
    </html>`
}
