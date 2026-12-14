import { site } from '../site'

// The top bar's menus: one page per product area, channel and resource.
export interface NavItem {
  name: string
  line: string
  href: string
  icon?: string // Lucide icon in src/icons
  brand?: string // brand icon in public/icons
}

export const product = {
  groups: [
    {
      title: 'Sell and support',
      items: [
        { name: 'Agents', line: 'A team that sells and runs the shop', href: '/agents', icon: 'bot' },
        { name: 'Build and train', line: 'Skills, guardrails and tests', href: '/train', icon: 'flask-conical' },
        { name: 'Inbox', line: 'Every channel in one place', href: '/inbox', icon: 'inbox' },
        { name: 'Bargaining', line: 'Deals within your limits', href: '/inbox#bargaining', icon: 'handshake' },
        { name: 'Returns', line: 'Exchanges first, refunds with your OK', href: '/orders#returns', icon: 'rotate-ccw' },
        { name: 'Bookings', line: 'Appointments booked in the chat', href: '/bookings', icon: 'calendar' },
      ],
    },
    {
      title: 'Run the shop',
      items: [
        { name: 'Ask your shop', line: 'Answers, files and changes you approve', href: '/ask', icon: 'message-circle' },
        { name: 'Claude & ChatGPT', line: 'Your shop in your AI app', href: '/claude-and-chatgpt', brand: 'claude' },
        { name: 'Orders and money', line: 'From paid to delivered', href: '/orders', icon: 'receipt' },
        { name: 'Catalogue', line: 'Products, stock and sizes', href: '/catalogue', icon: 'shopping-bag' },
        { name: 'Posts', line: 'Written and scheduled for you', href: '/posts', icon: 'megaphone' },
        { name: 'Routines', line: 'Jobs that run on their own', href: '/routines', icon: 'repeat' },
        { name: 'Reports', line: 'What sold and what needs you', href: '/reports', icon: 'chart-column' },
      ],
    },
  ],
  control: { name: 'Safety and control', line: 'Your rules, limits and approvals', href: '/safety', icon: 'shield-check' },
} satisfies { groups: { title: string; items: NavItem[] }[]; control: NavItem }

export const channels: NavItem[] = [
  { name: 'WhatsApp', line: 'Chats, products and payment links', href: '/channels/whatsapp', brand: 'whatsapp' },
  { name: 'Instagram', line: 'Direct messages', href: '/channels/instagram', brand: 'instagram' },
  { name: 'Messenger', line: 'Your Facebook page’s messages', href: '/channels/messenger', brand: 'messenger' },
  { name: 'Email', line: 'Your shop’s inbox', href: '/channels/email', brand: 'gmail' },
  { name: 'Website chat', line: 'A chat box on your site', href: '/channels/website-chat', icon: 'globe' },
  { name: 'Shop page', line: 'One link for your bio, no website needed', href: '/shop-page', icon: 'store' },
]
export const stores: NavItem = { name: 'Store connections', line: 'Shopify, WooCommerce and Google Sheets', href: '/channels#stores', icon: 'plug' }
export const integrations: NavItem = {
  name: 'All integrations',
  line: 'Payments, couriers, tracking and more',
  href: '/integrations',
  icon: 'layout-grid',
}

export const resources: NavItem[] = [
  { name: 'Docs', line: 'Guides for every feature', href: site.docs, icon: 'book-open' },
  { name: 'Self-host', line: 'Install Harbor on your server', href: '/self-host', icon: 'server' },
  { name: 'Open source', line: 'Licence, code and how to help', href: '/open-source', brand: 'github' },
  { name: 'Changelog', line: 'What’s new', href: `${site.github}/commits/main`, icon: 'file-text' },
  ]
