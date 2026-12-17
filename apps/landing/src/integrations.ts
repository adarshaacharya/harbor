// Every service Harbor works with, for the integrations page. Each line is checked against the code and docs:
// channels (packages/channels), stores (packages/connectors), payments (packages/payments, docs sell/payments),
// couriers (packages/couriers, docs sell/delivery), ready-made apps (packages/shared/src/action-templates.ts),
// AI models (docs team/ai-models). Nothing here that isn't built.
import { site } from './site'

const doc = (path: string) => `${site.docs}/${path}/`

export type Integration = {
  name: string
  /** A brand icon in public/icons (Brand.astro), or an Icon name when there's none. */
  brand?: string
  icon?: string
  /** What the AI does with it. */
  line: string
  /** Where it works. */
  where?: string
  href: string
}
export type Group = { id: string; title: string; line: string; items: Integration[] }

export const groups: Group[] = [
  {
    id: 'channels',
    title: 'Where customers write',
    line: 'Every message in one inbox. The AI answers on each.',
    items: [
      {
        name: 'WhatsApp',
        brand: 'whatsapp',
        line: 'Product cards, buttons and payment links',
        where: 'Worldwide',
        href: '/channels/whatsapp',
      },
      {
        name: 'Instagram',
        brand: 'instagram',
        line: 'DMs and comments',
        where: 'Worldwide',
        href: '/channels/instagram',
      },
      {
        name: 'Messenger',
        brand: 'messenger',
        line: 'Your Facebook page’s chats',
        where: 'Worldwide',
        href: '/channels/messenger',
      },
      {
        name: 'Email',
        brand: 'gmail',
        line: 'Gmail, Zoho or your own domain',
        where: 'Worldwide',
        href: '/channels/email',
      },
      {
        name: 'Website chat',
        icon: 'globe',
        line: 'A chat box on your site',
        where: 'Worldwide',
        href: '/channels/website-chat',
      },
    ],
  },
  {
    id: 'products',
    title: 'Where products live',
    line: 'The AI sells from your real prices and stock.',
    items: [
      {
        name: 'Shopify',
        brand: 'shopify',
        line: 'Products and stock sync; orders go back to your store',
        where: 'Worldwide',
        href: doc('connect/store-or-sheet'),
      },
      {
        name: 'WooCommerce',
        brand: 'woo',
        line: 'Products and stock sync; orders go back to your store',
        where: 'Worldwide',
        href: doc('connect/store-or-sheet'),
      },
      {
        name: 'Google Sheets',
        brand: 'googlesheets',
        line: 'Sell what’s in your sheet; orders are written back',
        where: 'Worldwide',
        href: doc('connect/store-or-sheet'),
      },
    ],
  },
  {
    id: 'payments',
    title: 'Getting paid',
    line: 'The AI sends a payment link; the order is marked paid by itself. The money goes straight to you.',
    items: [
      {
        name: 'Stripe',
        brand: 'stripe',
        line: 'Card payments, and checks if a payment went through',
        where: 'Worldwide',
        href: doc('sell/payments'),
      },
      {
        name: 'PayPal',
        brand: 'paypal',
        line: 'Payments in 25 currencies',
        where: 'Worldwide',
        href: doc('sell/payments'),
      },
      { name: 'Mollie', brand: 'mollie.png', line: 'Payment links', where: 'Europe', href: doc('sell/payments') },
      {
        name: 'Razorpay',
        brand: 'razorpay',
        line: 'Payment links, and checks an order’s payments',
        where: 'India',
        href: doc('sell/payments'),
      },
      {
        name: 'Paystack',
        brand: 'paystack.png',
        line: 'Payment links',
        where: '4 African countries',
        href: doc('sell/payments'),
      },
      {
        name: 'Flutterwave',
        brand: 'flutterwave.png',
        line: 'Payment links',
        where: '11 African countries',
        href: doc('sell/payments'),
      },
      { name: 'Xendit', brand: 'xendit', line: 'Payment links', where: 'Southeast Asia', href: doc('sell/payments') },
      { name: 'Khalti', brand: 'khalti.png', line: 'Payment links', where: 'Nepal', href: doc('sell/payments') },
      { name: 'eSewa', brand: 'esewa.png', line: 'Payment links', where: 'Nepal', href: doc('sell/payments') },
    ],
  },
  {
    id: 'delivery',
    title: 'Delivery',
    line: 'Book the parcel from the order. Its progress comes back by itself.',
    items: [
      {
        name: 'Pathao',
        brand: 'pathao.png',
        line: 'Book and track deliveries',
        where: 'Nepal, Bangladesh',
        href: doc('sell/delivery'),
      },
      {
        name: 'Nepal Can Move',
        brand: 'nepalcanmove.png',
        line: 'Book and track deliveries',
        where: 'Nepal',
        href: doc('sell/delivery'),
      },
      {
        name: 'Steadfast',
        brand: 'steadfast.png',
        line: 'Book and track deliveries',
        where: 'Bangladesh',
        href: doc('sell/delivery'),
      },
      {
        name: 'RedX',
        brand: 'redx.png',
        line: 'Book and track deliveries',
        where: 'Bangladesh',
        href: doc('sell/delivery'),
      },
      {
        name: 'Shiprocket',
        brand: 'shiprocket.png',
        line: 'Book deliveries and print the label',
        where: 'India',
        href: doc('sell/delivery'),
      },
    ],
  },
  {
    id: 'tracking',
    title: 'Tracking and shipping',
    line: 'Paste a key and the AI answers “where is my order?” itself.',
    items: [
      {
        name: 'AfterShip',
        brand: 'aftership',
        line: 'Track parcels with about 1,100 couriers',
        where: 'Worldwide',
        href: doc('connect/connectors'),
      },
      {
        name: 'Shippo',
        brand: 'shippo.png',
        line: 'Track parcels with USPS, UPS, FedEx, DHL and more',
        where: 'Worldwide',
        href: doc('connect/connectors'),
      },
      {
        name: 'EasyPost',
        brand: 'easypost.png',
        line: 'Track parcels with USPS, UPS, FedEx, DHL and more',
        where: 'Worldwide',
        href: doc('connect/connectors'),
      },
      {
        name: 'ShipStation',
        brand: 'shipstation.png',
        line: 'Look up shipped orders and their tracking',
        where: 'Worldwide',
        href: doc('connect/connectors'),
      },
    ],
  },
  {
    id: 'returns',
    title: 'Returns and loyalty',
    line: 'Answers about returns and points, without a teammate.',
    items: [
      {
        name: 'Loop Returns',
        brand: 'loopreturns.png',
        line: 'Checks where a return or exchange is',
        where: 'Worldwide',
        href: doc('connect/connectors'),
      },
      {
        name: 'Smile.io',
        brand: 'smile.png',
        line: 'Looks up a customer’s reward points',
        where: 'Worldwide',
        href: doc('connect/connectors'),
      },
      {
        name: 'LoyaltyLion',
        brand: 'loyaltylion.png',
        line: 'Looks up a customer’s reward points',
        where: 'Worldwide',
        href: doc('connect/connectors'),
      },
    ],
  },
  {
    id: 'apps',
    title: 'Your AI apps and phone',
    line: 'Run the shop from where you already are.',
    items: [
      {
        name: 'Claude',
        brand: 'claude',
        line: 'Ask about sales, orders and stock; changes wait for your OK',
        href: '/claude-and-chatgpt',
      },
      {
        name: 'ChatGPT',
        brand: 'openai',
        line: 'Ask about sales, orders and stock; changes wait for your OK',
        href: '/claude-and-chatgpt',
      },
      { name: 'Telegram', brand: 'telegram', line: 'Alerts, approvals and Ask', href: doc('run/on-your-phone') },
    ],
  },
  {
    id: 'models',
    title: 'AI models',
    line: 'Bring your own key. You pay the provider, nothing in between.',
    items: [
      { name: 'OpenRouter', brand: 'openrouter', line: 'One key for every job', href: doc('team/ai-models') },
      { name: 'Vercel AI Gateway', brand: 'vercel', line: 'One key for every job', href: doc('team/ai-models') },
      { name: 'OpenAI', brand: 'openai', line: 'Your own key', href: doc('team/ai-models') },
      { name: 'Anthropic', brand: 'anthropic', line: 'Your own key', href: doc('team/ai-models') },
      { name: 'Gemini', brand: 'googlegemini', line: 'Your own key', href: doc('team/ai-models') },
      { name: 'DeepSeek', brand: 'deepseek', line: 'Your own key', href: doc('team/ai-models') },
      { name: 'Groq', brand: 'groq', line: 'Your own key', href: doc('team/ai-models') },
      { name: 'Mistral', brand: 'mistral', line: 'Your own key', href: doc('team/ai-models') },
      { name: 'Ollama', brand: 'ollama', line: 'Models on your own computer', href: doc('team/ai-models') },
      { name: 'LM Studio', brand: 'lmstudio', line: 'Models on your own computer', href: doc('team/ai-models') },
      { name: 'vLLM', brand: 'vllm', line: 'Models on your own server', href: doc('team/ai-models') },
    ],
  },
]

export const count = groups.reduce((n, g) => n + g.items.length, 0)

/** Ways to connect what isn't listed. */
export const own: { icon?: string; brand?: string; name: string; line: string; href: string }[] = [
  {
    icon: 'code',
    name: 'Your own API',
    line: 'Teach the AI to call your own system, like a warehouse.',
    href: doc('connect/connectors'),
  },
  { icon: 'link', name: 'Webhooks', line: 'Send orders, chats and more to other apps.', href: doc('connect/webhooks') },
  {
    icon: 'plug',
    name: 'MCP address',
    line: 'Its tools go to the agents that work for you.',
    href: doc('connect/connectors'),
  },
  {
    brand: 'github',
    name: 'Add one',
    line: 'Harbor is open source. Build it once, every shop gets it.',
    href: site.github,
  },
]
