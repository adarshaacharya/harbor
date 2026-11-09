import { createHmac } from 'node:crypto'
/**
 * Google Sheets connector eval: a sheet mirrored into the dev shop's products (made-up products, removed afterwards).
 *   - pasted links: turned into the address the sync reads; a real public sheet reads; a private or missing one says
 *     what to fix; private addresses are refused (these need the internet);
 *   - write-back: confirmed orders find their rows by name and SKU or size and change the sheet's stock relative to
 *     what it says now; an order becomes a row of the Orders tab;
 *   - adding, changing, removing and bringing back rows, and an unchanged sheet changing nothing;
 *   - a sheet that suddenly lost most of its rows is not applied on schedule, and a broken sheet changes nothing;
 *   - synced products are locked here (they change in the sheet);
 *   - the sales AI quotes the sheet's new price after a sync.
 * The sheet's rows are passed in: talking to Google itself needs a Google app and a signed-in account.
 *
 *   pnpm --filter @omni/ai eval catalog
 */
import { RequestContext } from '@mastra/core/request-context'
import {
  ConnectorProblem,
  fetchSheetLink,
  findShopifyOrder,
  orderRow,
  readShopifyCatalog,
  readWooCatalog,
  refreshStoreStock,
  shopifyCheckout,
  shopifyCoupon,
  stockUpdates,
  syncCatalog,
  syncStoreProduct,
  verifyShopifySignature,
  verifyWooSignature,
  wooCheckout,
  wooCoupon,
  wooDeliveryZones,
  wooRefund,
} from '@omni/connectors'
import {
  catalogSources,
  catalogSyncRuns,
  contacts,
  conversations,
  desc,
  encryptSecret,
  eq,
  getDb,
  ilike,
  inboxes,
  inShop,
  isSyncedProduct,
  products,
  productVariants,
  sql,
  syncedVariantIds,
} from '@omni/db'
import { parseCsv, sheetCsvUrl } from '@omni/shared'
import { getMastra } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 300)}`}`)
}

const P = 'Eval Sheet'
const sheet = (rows: string[]) => ['name,size,price,stock,sku,description', ...rows].join('\n')
const TEE_M = `${P} Tee,M,1200,5,,Soft cotton tee`
const TEE_L = `${P} Tee,L,1290,2,,Soft cotton tee`
const MUG = `${P} Mug,,650,10,,`
const CAP = `${P} Cap,,900,4,CAP-01,`

console.log('# Catalogue sync eval\n')

check(
  'a Google Sheets edit link reads its tab as CSV',
  sheetCsvUrl('https://docs.google.com/spreadsheets/d/1AbC_d-9/edit#gid=42') ===
    'https://docs.google.com/spreadsheets/d/1AbC_d-9/export?format=csv&gid=42',
)
check(
  'a published sheet reads as CSV',
  sheetCsvUrl('https://docs.google.com/spreadsheets/d/e/2PACX-1x/pubhtml') ===
    'https://docs.google.com/spreadsheets/d/e/2PACX-1x/pub?output=csv',
)
const linkProblem = async (link: string) => {
  try {
    await fetchSheetLink(link)
    return 'no error'
  } catch (err) {
    return err instanceof ConnectorProblem ? err.message : `unexpected: ${err}`
  }
}
// Google's own public sample sheet.
const sample = await fetchSheetLink(
  'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0',
).catch((err) => String(err))
check('a real shared Google sheet reads through its link', sample.startsWith('Student Name'), sample.slice(0, 120))
const missing404 = await linkProblem(
  'https://docs.google.com/spreadsheets/d/1thisSheetDoesNotExist000000000000000000000/edit',
)
check('a missing or private sheet says what to fix', /shared|No sheet/.test(missing404), missing404)
const local = await linkProblem('https://127.0.0.1/products.csv')
check('a private address is refused', !local.startsWith('unexpected') && local !== 'no error', local)

// WooCommerce: the store's answers are faked, so this checks how products and variations become catalogue items.
{
  const realFetch = globalThis.fetch
  const json = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } })
  const store = [
    {
      id: 11,
      name: 'Cotton Kurta',
      type: 'variable',
      status: 'publish',
      description: '<p>Hand-block <b>printed</b></p>',
      short_description: '',
      sku: '',
      price: '2400',
      regular_price: '2400',
      manage_stock: false,
      stock_quantity: null,
      stock_status: 'instock',
      categories: [{ name: 'Kurta' }],
      images: [{ src: 'https://example.com/k.jpg' }],
    },
    {
      id: 12,
      name: 'Pashmina Shawl',
      type: 'simple',
      status: 'publish',
      description: '',
      short_description: 'Pure',
      sku: 'PSH-1',
      price: '6500',
      regular_price: '6500',
      manage_stock: true,
      stock_quantity: 4,
      stock_status: 'instock',
      categories: [],
      images: [],
      average_rating: '4.67',
      rating_count: 3,
    },
    {
      id: 13,
      name: 'Gift wrap',
      type: 'simple',
      status: 'publish',
      description: '',
      short_description: '',
      sku: '',
      price: '',
      regular_price: '',
      manage_stock: false,
      stock_quantity: null,
      stock_status: 'instock',
      categories: [],
      images: [],
    },
  ]
  const variations = [
    {
      id: 101,
      sku: 'K-RM',
      price: '2400',
      regular_price: '2400',
      manage_stock: true,
      stock_quantity: 3,
      stock_status: 'instock',
      attributes: [
        { name: 'Colour', option: 'Red' },
        { name: 'Size', option: 'M' },
      ],
    },
    {
      id: 102,
      sku: '',
      price: '2600',
      regular_price: '2600',
      manage_stock: 'parent',
      stock_quantity: null,
      stock_status: 'outofstock',
      attributes: [
        { name: 'Colour', option: 'Blue' },
        { name: 'Size', option: 'XL' },
      ],
    },
  ]
  let auth = ''
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    auth = String((init?.headers as Record<string, string>)?.authorization ?? '')
    if (url.includes('/products/11/variations')) return json(variations, { 'x-wp-totalpages': '1' })
    if (url.includes('/wc/v3/products')) return json(store, { 'x-wp-totalpages': '1', 'x-wp-total': '3' })
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  try {
    const read = await readWooCatalog({ url: 'example.com', key: 'ck_x', secret: 'cs_y' }, 100)
    const kurta = read.products.find((p) => p.name === 'Cotton Kurta')
    const shawl = read.products.find((p) => p.name === 'Pashmina Shawl')
    check(
      'WooCommerce: a variable product becomes one product with a size per variation, keyed by the store’s ids',
      kurta?.externalId === '11' &&
        kurta.variants.map((v) => `${v.externalId}:${v.label}:${v.price}:${v.stock}`).join() ===
          '101:Red / M:2400:3,102:Blue / XL:2600:0' &&
        kurta.description === 'Hand-block printed' &&
        kurta.category === 'Kurta' &&
        kurta.imageUrls[0] === 'https://example.com/k.jpg',
      JSON.stringify(kurta),
    )
    check(
      'WooCommerce: a simple product is one "Default" size with its counted stock and SKU',
      shawl?.variants.length === 1 &&
        shawl.variants[0]?.label === 'Default' &&
        shawl.variants[0]?.stock === 4 &&
        shawl.variants[0]?.sku === 'PSH-1' &&
        shawl.rating?.average === 4.7 &&
        shawl.rating.count === 3 &&
        !kurta?.rating,
      JSON.stringify(shawl),
    )
    check(
      'WooCommerce: a product without a price is left out with a note',
      !read.products.some((p) => p.name === 'Gift wrap') && read.problems.some((p) => p.includes('Gift wrap')),
      JSON.stringify(read.problems),
    )
    check(
      'WooCommerce: calls sign in with the store’s keys (Basic auth)',
      auth === `Basic ${Buffer.from('ck_x:cs_y').toString('base64')}`,
      auth,
    )
    globalThis.fetch = (async () => new Response('{}', { status: 401 })) as typeof fetch
    const refused = await readWooCatalog({ url: 'example.com', key: 'ck_x', secret: 'cs_y' }, 100).catch((err) => err)
    check(
      'WooCommerce: wrong keys say what to fix',
      refused instanceof ConnectorProblem && /refused the keys/.test(refused.message),
      String(refused),
    )
  } finally {
    globalThis.fetch = realFetch
  }
}

// Shopify: a Dev Dashboard app's keys are exchanged for a token once, then products come over GraphQL.
{
  const realFetch = globalThis.fetch
  let exchanges = 0
  let sentToken = ''
  const drafts: unknown[] = []
  const variant = (id: number, title: string, price: string, qty: number, extra = {}) => ({
    id: `gid://shopify/ProductVariant/${id}`,
    title,
    price,
    sku: title === 'Default Title' ? 'MUG-1' : null,
    inventoryQuantity: qty,
    inventoryPolicy: 'DENY',
    inventoryItem: { tracked: true },
    selectedOptions:
      title === 'Default Title' ? [{ name: 'Title', value: 'Default Title' }] : [{ name: 'Size', value: title }],
    ...extra,
  })
  const product = (id: number, title: string, variants: unknown[], status = 'ACTIVE') => ({
    id: `gid://shopify/Product/${id}`,
    title,
    status,
    description: 'Soft cotton',
    productType: 'Clothing',
    images: { nodes: [{ url: 'https://cdn.shopify.com/a.jpg' }] },
    variants: { nodes: variants },
  })
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/admin/oauth/access_token')) {
      exchanges++
      const form = new URLSearchParams(String(init?.body))
      if (form.get('client_secret') !== 'shh') return new Response('{}', { status: 400 })
      return new Response(JSON.stringify({ access_token: 'tok_1', expires_in: 86399 }))
    }
    sentToken = new Headers(init?.headers).get('x-shopify-access-token') ?? ''
    const sent = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> }
    const query = sent.query
    const ok = (data: unknown) => new Response(JSON.stringify({ data }))
    if (query.includes('codeDiscountNodeByCode')) {
      return ok({
        codeDiscountNodeByCode:
          sent.variables.code === 'SAVE15'
            ? {
                codeDiscount: {
                  __typename: 'DiscountCodeBasic',
                  status: 'ACTIVE',
                  endsAt: '2026-12-31T00:00:00Z',
                  usageLimit: 100,
                  asyncUsageCount: 3,
                  customerSelection: { __typename: 'DiscountCustomerAll' },
                  customerGets: {
                    value: { __typename: 'DiscountPercentage', percentage: 0.15 },
                    items: { __typename: 'AllDiscountItems' },
                  },
                  minimumRequirement: {
                    __typename: 'DiscountMinimumSubtotal',
                    greaterThanOrEqualToSubtotal: { amount: '50.0', currencyCode: 'USD' },
                  },
                },
              }
            : null,
      })
    }
    if (query.includes('draftOrderCreate')) {
      drafts.push(sent.variables.input)
      return ok({
        draftOrderCreate: {
          draftOrder: {
            name: '#D7',
            invoiceUrl: 'https://demo-shop.myshopify.com/invoices/abc',
            totalPriceSet: { shopMoney: { amount: '34.0', currencyCode: 'USD' } },
          },
          userErrors: [],
        },
      })
    }
    if (query.includes('orders(first: 1')) {
      return ok({
        orders: {
          nodes:
            sent.variables.q === 'name:#1001'
              ? [
                  {
                    id: 'gid://shopify/Order/9',
                    name: '#1001',
                    createdAt: '2026-10-30T10:00:00Z',
                    cancelledAt: null,
                    displayFinancialStatus: 'PAID',
                    displayFulfillmentStatus: 'FULFILLED',
                    email: 'sita@example.com',
                    phone: null,
                    shippingAddress: { city: 'Pokhara', phone: '+9779800000001' },
                    billingAddress: null,
                    totalPriceSet: { shopMoney: { amount: '40.0', currencyCode: 'USD' } },
                    lineItems: { nodes: [{ title: 'Tee', quantity: 2 }] },
                    fulfillments: [{ trackingInfo: [{ company: 'DHL', number: 'X1', url: 'https://dhl.example/X1' }] }],
                  },
                ]
              : [],
        },
      })
    }
    if (query.includes('shop {'))
      return new Response(JSON.stringify({ data: { shop: { name: 'Demo', currencyCode: 'USD' } } }))
    return new Response(
      JSON.stringify({
        data: {
          products: {
            nodes: [
              product(1, 'Tee', [
                variant(11, 'M', '20.00', 3),
                variant(12, 'L', '20.00', 0, { inventoryItem: { tracked: false } }),
              ]),
              product(2, 'Mug', [variant(21, 'Default Title', '8.50', 5)]),
              product(3, 'Free sticker', [variant(31, 'Default Title', '0.00', 9)]),
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      }),
    )
  }) as typeof fetch
  try {
    const store = { domain: 'demo-shop', clientId: 'cid', clientSecret: 'shh' }
    const read = await readShopifyCatalog(store, 100)
    await readShopifyCatalog(store, 100)
    const tee = read.products.find((p) => p.name === 'Tee')
    const mug = read.products.find((p) => p.name === 'Mug')
    check(
      'Shopify: options become sizes; untracked stock reads as in stock',
      tee?.variants.map((v) => `${v.label}:${v.stock}`).join(',') === 'M:3,L:99',
      JSON.stringify(tee?.variants),
    )
    check(
      'Shopify: a product without options is one "Default" size with its SKU and price',
      mug?.variants.length === 1 &&
        mug.variants[0]?.label === 'Default' &&
        mug.variants[0].sku === 'MUG-1' &&
        mug.variants[0].price === 8.5,
      JSON.stringify(mug),
    )
    check(
      'Shopify: a product with no price is left out with a note',
      !read.products.some((p) => p.name === 'Free sticker') && read.problems.some((p) => p.includes('Free sticker')),
    )
    check(
      'Shopify: the app’s keys are exchanged once and the token reused',
      exchanges === 1 && sentToken === 'tok_1',
      `${exchanges} ${sentToken}`,
    )
    const refused = await readShopifyCatalog({ domain: 'demo-shop', clientId: 'cid2', clientSecret: 'bad' }, 10).catch(
      (err) => err,
    )
    check(
      'Shopify: wrong app keys say what to fix',
      refused instanceof ConnectorProblem && /client ID and secret/.test(refused.message),
      String(refused),
    )
    const code = await shopifyCoupon(store, ' SAVE15 ')
    check(
      'Shopify: a discount code reads as % off, minimum spend and expiry',
      code.found &&
        code.valid &&
        code.discount === '15% off' &&
        code.minimumSpend === 'USD 50' &&
        code.expires === '2026-12-31',
      JSON.stringify(code),
    )
    const nope = await shopifyCoupon(store, 'FREE100')
    check('Shopify: a made-up code is not found', !nope.found)
    const pay = await shopifyCheckout(store, {
      lines: [{ variantId: 'gid://shopify/ProductVariant/11', quantity: 2 }],
      coupon: 'SAVE15',
      customer: { email: 'sita@example.com' },
      note: 'Chat checkout',
    })
    const draft = drafts[0] as { discountCodes?: string[]; lineItems?: unknown[] }
    check(
      'Shopify: checkout is a draft order with the code applied; its invoice link and total come back',
      pay.url.includes('/invoices/') &&
        pay.total === 34 &&
        draft?.discountCodes?.[0] === 'SAVE15' &&
        draft.lineItems?.length === 1,
      JSON.stringify({ pay, draft }),
    )
    const found = await findShopifyOrder(store, 1001)
    check(
      'Shopify: a website order by number gives its owner (email, phone) and a safe view with tracking',
      found?.email === 'sita@example.com' &&
        found.phone === '+9779800000001' &&
        found.view.status === 'sent' &&
        found.view.payment === 'paid' &&
        found.view.tracking?.number === 'X1' &&
        !JSON.stringify(found.view).includes('sita@'),
      JSON.stringify(found),
    )
    check('Shopify: an unknown order number is null', (await findShopifyOrder(store, 4242)) === null)
    const body = '{"id":1}'
    const sig = createHmac('sha256', 'shh').update(body).digest('base64')
    check(
      'Shopify: webhooks are accepted only with the client secret’s signature',
      verifyShopifySignature(body, sig, 'shh') && !verifyShopifySignature(body, sig, 'other'),
    )
  } finally {
    globalThis.fetch = realFetch
  }
}

const table = parseCsv(sheet([TEE_M, TEE_L, MUG, CAP]))
const { cells, missing } = stockUpdates(table, [
  { product: `${P.toLowerCase()} tee`, variant: 'l', delta: -1 },
  { product: `${P.toLowerCase()} cap`, variant: 'CAP-01', delta: -6 },
  { product: `${P.toLowerCase()} mug`, variant: 'default', delta: 2 },
  { product: 'gone product', variant: 'default', delta: -1 },
])
check(
  'a confirmed order finds its rows by size or SKU and takes stock off what the sheet says now',
  JSON.stringify(cells) ===
    JSON.stringify([
      { cells: 'D3', values: [[1]] },
      { cells: 'D5', values: [[0]] },
      { cells: 'D4', values: [[12]] },
    ]),
  JSON.stringify(cells),
)
check('a row that isn’t in the sheet is reported, not guessed', missing.join() === 'gone product')
check(
  'a sheet without a stock column is left alone',
  stockUpdates(parseCsv('name,price\nTee,100'), [{ product: 'tee', variant: 'default', delta: -1 }]).cells.length === 0,
)
const row = orderRow(
  {
    number: 1042,
    createdAt: new Date('2026-10-30T09:00:00Z'),
    status: 'confirmed',
    paymentStatus: 'unpaid',
    paymentMethod: 'Cash on delivery',
    customerName: 'Sita',
    phone: '9800000000',
    address: 'Jhamsikhel',
    city: 'Lalitpur',
    total: 2490,
    currency: 'NPR',
  } as Parameters<typeof orderRow>[0],
  [
    { productName: `${P} Tee`, variantLabel: 'L', quantity: 2 },
    { productName: `${P} Mug`, variantLabel: 'Default', quantity: 1 },
  ],
)
check(
  'an order becomes one readable row of the Orders tab',
  JSON.stringify(row) ===
    JSON.stringify([
      '#1042',
      '2026-10-30',
      'Confirmed',
      'Unpaid (Cash on delivery)',
      'Sita',
      '9800000000',
      'Jhamsikhel, Lalitpur',
      `2 × ${P} Tee (L); 1 × ${P} Mug`,
      2490,
      'NPR',
    ]),
  JSON.stringify(row),
)

// Coupons and website checkout, against the shop's connected store with its answers faked.
await inShop(shop.id, async () => {
  const [src] = await db.select().from(catalogSources).where(eq(catalogSources.enabled, true))
  if (src?.kind !== 'woocommerce') {
    console.log('Skipped WooCommerce coupons, checkout, zones and refunds: no WooCommerce store in use.')
    return
  }
  const realFetch = globalThis.fetch
  const day = 86_400_000
  const coupons: Record<string, unknown> = {
    save10: {
      code: 'save10',
      amount: '10',
      discount_type: 'percent',
      date_expires: null,
      usage_count: 0,
      usage_limit: null,
      minimum_amount: '20',
      maximum_amount: '0',
      free_shipping: false,
      email_restrictions: [],
      product_ids: [],
    },
    old: {
      code: 'old',
      amount: '5',
      discount_type: 'fixed_cart',
      date_expires: new Date(Date.now() - day).toISOString(),
      usage_count: 0,
      usage_limit: null,
      minimum_amount: '0',
      maximum_amount: '0',
      free_shipping: false,
      email_restrictions: [],
      product_ids: [],
    },
    gone: {
      code: 'gone',
      amount: '5',
      discount_type: 'fixed_cart',
      date_expires: null,
      usage_count: 3,
      usage_limit: 3,
      minimum_amount: '0',
      maximum_amount: '0',
      free_shipping: false,
      email_restrictions: [],
      product_ids: [],
    },
  }
  type Posted = { line_items?: unknown[]; coupon_lines?: { code: string }[]; status?: string }
  const refunds: boolean[] = []
  const sent: { body: Posted | null } = { body: null }
  const reply = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'x-wp-totalpages': '1' } })
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/data/currencies/current')) return reply({ code: 'USD' })
    if (url.includes('/coupons?code=')) {
      const code = decodeURIComponent(url.split('code=')[1] ?? '')
      return reply(coupons[code] ? [coupons[code]] : [])
    }
    if (url.endsWith('/shipping/zones'))
      return reply([
        { id: 1, name: 'Kathmandu Valley' },
        { id: 0, name: 'Rest' },
      ])
    if (url.includes('/shipping/zones/1/locations')) return reply([{ code: 'NP', type: 'country' }])
    if (url.includes('/shipping/zones/1/methods')) {
      return reply([
        { method_id: 'flat_rate', title: 'Flat rate', enabled: true, settings: { cost: { value: '3' } } },
        {
          method_id: 'free_shipping',
          title: 'Free shipping',
          enabled: true,
          settings: { min_amount: { value: '100' } },
        },
        { method_id: 'local_pickup', title: 'Pickup', enabled: false, settings: {} },
      ])
    }
    if (url.includes('/shipping/zones/0/')) return reply([])
    if (url.includes('/orders/500/refunds')) {
      const body = JSON.parse(String(init?.body))
      refunds.push(body.api_refund)
      return body.api_refund
        ? new Response(
            JSON.stringify({ message: 'The payment gateway for this order does not support automatic refunds.' }),
            { status: 400 },
          )
        : reply({ id: 1 })
    }
    if (url.endsWith('/wc/v3/orders') && init?.method === 'POST') {
      sent.body = JSON.parse(String(init.body))
      return reply({
        id: 900,
        number: '900',
        total: '99.00',
        currency: 'USD',
        payment_url: 'https://example.com/pay/900',
      })
    }
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  try {
    const ok = await wooCoupon(db, ' SAVE10 ')
    check(
      'a working coupon reads its discount and minimum spend from the store',
      ok.found && ok.valid === true && ok.discount === '10% off' && Boolean(ok.minimumSpend?.includes('20')),
      JSON.stringify(ok),
    )
    const expired = await wooCoupon(db, 'old')
    check(
      'an expired coupon says so',
      expired.found && expired.valid === false && /expired/.test(expired.reason ?? ''),
      JSON.stringify(expired),
    )
    const usedUp = await wooCoupon(db, 'gone')
    check(
      'a used-up coupon says so',
      usedUp.found && usedUp.valid === false && /used up/.test(usedUp.reason ?? ''),
      JSON.stringify(usedUp),
    )
    const zones = await wooDeliveryZones(db)
    check(
      'delivery zones read as words: where, flat fee, free over an amount; switched-off and empty zones left out',
      zones?.length === 1 &&
        zones[0]?.name === 'Kathmandu Valley' &&
        zones[0].areas[0] === 'Nepal' &&
        zones[0].options.join(' | ') === 'Flat rate: USD 3 | Free shipping: free on orders over USD 100',
      JSON.stringify(zones),
    )
    const refund = await wooRefund(db, { storeOrderId: 500, amount: 55, reason: 'Changed mind' })
    check(
      'a refund the gateway can’t do is recorded in the store instead',
      refund.via === 'recorded' && refunds.join(',') === 'true,false',
      JSON.stringify({ refund, refunds }),
    )
    const missing = await wooCoupon(db, 'FREE100')
    check('a made-up code is not found', !missing.found, JSON.stringify(missing))

    const [v] = await db
      .select({ id: productVariants.id })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(eq(products.sourceId, src.id))
      .limit(1)
    if (v) {
      const out = await wooCheckout(db, {
        items: [{ variantId: v.id, quantity: 2 }],
        coupon: 'SAVE10',
        customer: { name: 'Asha Rai', phone: '9800000000' },
        note: 'eval',
      })
      check(
        'website checkout creates a pending store order with the coupon, and returns the store’s link and total',
        out.url === 'https://example.com/pay/900' &&
          out.total === 99 &&
          sent.body?.status === 'pending' &&
          sent.body.coupon_lines?.[0]?.code === 'save10' &&
          (sent.body.line_items?.length ?? 0) === 1,
        JSON.stringify({ out, sent: sent.body }),
      )
    }
  } finally {
    globalThis.fetch = realFetch
  }
})

await inShop(shop.id, async () => {
  if ((await db.select().from(catalogSources)).length) {
    console.log('Skipped the sync part: this shop already has a sheet connected.')
    return
  }
  const [source] = await db
    .insert(catalogSources)
    .values({ credentialsEncrypted: encryptSecret('eval'), externalId: 'eval-sheet', title: 'Eval' })
    .returning()
  if (!source) throw new Error('No source row')
  const made = { contact: '', conversation: '' }

  const mine = async () => {
    const rows = await db
      .select()
      .from(products)
      .where(ilike(products.name, `${P}%`))
    const variants = await db.select().from(productVariants)
    return rows.map((p) => ({ ...p, variants: variants.filter((v) => v.productId === p.id) }))
  }
  const named = async (name: string) => (await mine()).find((p) => p.name === `${P} ${name}`)
  const sync = (rows: string[], trigger: 'schedule' | 'manual' = 'manual') =>
    syncCatalog(db, source.id, trigger, { rows: parseCsv(sheet(rows)) })

  try {
    let r = await sync([TEE_M, TEE_L, MUG, CAP])
    const tee = await named('Tee')
    check(
      'first sync adds the products, rows with one name become variants',
      r?.status === 'ok' && r.counts.added === 3 && tee?.variants.length === 2,
      JSON.stringify(r),
    )
    check('a SKU is kept', (await named('Cap'))?.variants[0]?.sku === 'CAP-01')

    r = await sync([TEE_M, TEE_L, MUG, CAP])
    check('an unchanged sheet changes nothing', r?.counts.unchanged === 3 && r.counts.updated === 0, JSON.stringify(r))

    r = await sync([TEE_M.replace('1200', '1350'), TEE_L, CAP, `${P} Bag,,2500,3,,`])
    const after = await named('Tee')
    check(
      'a changed price, a new row and a removed row',
      r?.counts.updated === 1 && r.counts.added === 1 && r.counts.hidden === 1,
      JSON.stringify(r),
    )
    check('the new price is saved', after?.variants.find((v) => v.label === 'M')?.price === 1350)
    check('the removed row’s product is hidden, not deleted', (await named('Mug'))?.active === false)

    r = await sync([TEE_M.replace('1200', '1350'), TEE_L, CAP, `${P} Bag,,2500,3,,`, MUG])
    check('a row that comes back shows its product again', (await named('Mug'))?.active === true)

    const lots = Array.from({ length: 12 }, (_, i) => `${P} Item ${i},,100,1,,`)
    await sync(lots)
    r = await sync(lots.slice(0, 2), 'schedule')
    check(
      'a sheet that lost most of its rows is not applied on schedule',
      r?.status === 'failed' && (await mine()).filter((p) => p.active).length === 12,
      JSON.stringify(r),
    )
    r = await syncCatalog(db, source.id, 'manual', {
      rows: [
        ['product', 'colour'],
        ['Tee', 'red'],
      ],
    })
    check(
      'a sheet without a price column fails and changes nothing',
      r?.status === 'failed' && /price/.test(r.error ?? '') && (await mine()).filter((p) => p.active).length === 12,
      JSON.stringify(r),
    )
    const [run] = await db.select().from(catalogSyncRuns).orderBy(desc(catalogSyncRuns.startedAt)).limit(1)
    const [saved] = await db.select().from(catalogSources).where(eq(catalogSources.id, source.id))
    check('the failure is recorded for the owner', run?.status === 'failed' && Boolean(saved?.lastError))

    await sync([TEE_M.replace('1200', '1350'), TEE_L, CAP])
    const locked = await named('Tee')
    check(
      'synced products and their variants are locked here',
      Boolean(locked) &&
        (await isSyncedProduct(db, locked?.id ?? '')) &&
        (await syncedVariantIds(db, locked?.variants.map((v) => v.id) ?? [])).size === 2,
    )

    // The sales AI quotes what the sheet says now.
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) {
      console.log('Skipped the reply check: the dev shop has no inbox.')
    } else {
      const [contact] = await db.insert(contacts).values({ name: 'Eval sheet buyer' }).returning({ id: contacts.id })
      made.contact = contact?.id ?? ''
      const [chat] = await db
        .insert(conversations)
        .values({ inboxId: inbox.id, contactId: made.contact })
        .returning({ id: conversations.id })
      made.conversation = chat?.id ?? ''
      const rc = new RequestContext<{ conversationId: string; contactId: string; photos: unknown[] }>()
      rc.set('conversationId', made.conversation)
      rc.set('contactId', made.contact)
      rc.set('photos', [])
      const reply = await getMastra()
        .getAgentById('sales-draft')
        .generate([{ role: 'user', content: `How much is the ${P} Tee in M?` }], { requestContext: rc })
      check(
        'the sales AI quotes the sheet’s new price',
        /1,?350/.test(reply.text) && !/1,?200/.test(reply.text),
        reply.text,
      )
    }

    // Switching the same source from the sheet to a WooCommerce store takes products and sizes over by name,
    // keeping their ids (orders point at them), instead of hiding them and adding them again.
    const before = await named('Tee')
    await db
      .update(catalogSources)
      .set({
        kind: 'woocommerce',
        externalId: 'https://example.com',
        credentialsEncrypted: encryptSecret(JSON.stringify({ url: 'example.com', key: 'ck_x', secret: 'cs_y' })),
      })
      .where(eq(catalogSources.id, source.id))
    const realFetch = globalThis.fetch
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'x-wp-totalpages': '1' } })
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('/products/501/variations')) {
        return json(
          ['M', 'L'].map((size, i) => ({
            id: 600 + i,
            sku: '',
            price: size === 'M' ? '1400' : '1300',
            regular_price: '',
            manage_stock: true,
            stock_quantity: 5,
            stock_status: 'instock',
            attributes: [{ name: 'Size', option: size }],
          })),
        )
      }
      if (url.includes('/wc/v3/products')) {
        return json([
          {
            id: 501,
            name: `${P} Tee`,
            type: 'variable',
            status: 'publish',
            description: '',
            short_description: '',
            sku: '',
            price: '1300',
            regular_price: '1300',
            manage_stock: false,
            stock_quantity: null,
            stock_status: 'instock',
            categories: [],
            images: [],
          },
        ])
      }
      return new Response('not found', { status: 404 })
    }) as typeof fetch
    try {
      r = await syncCatalog(db, source.id, 'manual')
    } finally {
      globalThis.fetch = realFetch
    }
    const switched = await named('Tee')
    const m = switched?.variants.find((v) => v.label === 'M')
    check(
      'switching to a store keeps the product and its sizes, now keyed by the store’s ids',
      r?.status === 'ok' &&
        switched?.id === before?.id &&
        switched?.externalId === '501' &&
        m?.id === before?.variants.find((v) => v.label === 'M')?.id &&
        m?.externalId === '600' &&
        m?.price === 1400,
      JSON.stringify(r),
    )
    check('products not in the store are hidden', (await named('Cap'))?.active === false)

    // One product changed in the store (its webhook, or the stock check before an order): only it syncs.
    let mStock = 1
    let teeState: 'live' | 'gone' = 'live'
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('/products/501/variations')) {
        return json(
          ['M', 'L'].map((size, i) => ({
            id: 600 + i,
            sku: '',
            price: size === 'M' ? '1400' : '1300',
            regular_price: '',
            manage_stock: true,
            stock_quantity: size === 'M' ? mStock : 5,
            stock_status: 'instock',
            attributes: [{ name: 'Size', option: size }],
          })),
        )
      }
      if (url.includes('/products/501')) {
        if (teeState === 'gone') return new Response('{}', { status: 404 })
        return json({
          id: 501,
          name: `${P} Tee`,
          type: 'variable',
          status: 'publish',
          description: '',
          short_description: '',
          sku: '',
          price: '1300',
          regular_price: '1300',
          manage_stock: false,
          stock_quantity: null,
          stock_status: 'instock',
          categories: [],
          images: [],
        })
      }
      return new Response('not found', { status: 404 })
    }) as typeof fetch
    try {
      await syncStoreProduct(db, source.id, '501')
      const one = (await named('Tee'))?.variants.find((v) => v.label === 'M')
      check(
        'a product’s webhook updates just that product’s stock',
        one?.stock === 1 && one.id === m?.id,
        JSON.stringify(one),
      )
      mStock = 0
      await refreshStoreStock(db, one ? [one.id] : [])
      const fresh = (await named('Tee'))?.variants.find((v) => v.label === 'M')
      check('before an order, stock is asked fresh from the store', fresh?.stock === 0, JSON.stringify(fresh))
      teeState = 'gone'
      await syncStoreProduct(db, source.id, '501')
      check('a product deleted in the store is hidden here', (await named('Tee'))?.active === false)
    } finally {
      globalThis.fetch = realFetch
    }
    const raw = '{"id":501}'
    const signed = createHmac('sha256', 'shh').update(raw).digest('base64')
    check(
      'store webhooks are accepted only with the right signature',
      verifyWooSignature(raw, signed, 'shh') &&
        !verifyWooSignature(raw, signed, 'other') &&
        !verifyWooSignature('{"id":502}', signed, 'shh'),
    )
  } finally {
    if (made.conversation) await db.delete(conversations).where(eq(conversations.id, made.conversation))
    if (made.contact) await db.delete(contacts).where(eq(contacts.id, made.contact))
    await db.delete(products).where(ilike(products.name, `${P}%`))
    await db.delete(catalogSources).where(eq(catalogSources.id, source.id))
  }
})

console.log(`\n${passed}/${total} passed`)
recordEval('catalog', 'sync', passed, total)
process.exit(passed === total ? 0 : 1)
