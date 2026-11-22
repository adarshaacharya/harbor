import { useQuery } from '@tanstack/react-query'
import { Link, Outlet, useLocation } from '@tanstack/react-router'
import {
  Activity,
  Bell,
  Bot,
  ChartColumn,
  CircleUser,
  Clock,
  Cpu,
  CreditCard,
  FileText,
  History,
  Link2,
  MessageSquareReply,
  Palette,
  Plug,
  Radio,
  ScrollText,
  Send,
  Store,
  Tag,
  TextCursorInput,
  TicketPercent,
  Users,
  Zap,
} from 'lucide-react'
import { useAbility } from '@/hooks/use-ability'
import {
  cannedResponsesQuery,
  customerFieldsQuery,
  inboxesQuery,
  labelsQuery,
  systemQuery,
  templatesQuery,
  usersQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { SidebarNav } from './components/sidebar-nav'

/** Pages with a live preview beside the form get more room. */
const WIDE = [
  '/settings/payments',
  '/settings/connectors/woocommerce',
  '/settings/connectors/shopify',
  '/settings/connectors/sheet',
]

export function Settings() {
  const wide = WIDE.includes(useLocation({ select: (l) => l.pathname }))
  const { data: inboxes } = useQuery(inboxesQuery)
  const { data: users } = useQuery(usersQuery)
  const { data: labels } = useQuery(labelsQuery)
  const { data: fields } = useQuery(customerFieldsQuery)
  const { data: replies } = useQuery(cannedResponsesQuery)
  const { data: templates } = useQuery(templatesQuery)
  const canManage = useAbility().can('update', 'Workspace')
  const { data: system } = useQuery({ ...systemQuery, enabled: canManage })
  const sections = [
    {
      title: 'Shop',
      items: [
        { title: 'Shop', href: '/settings/shop', icon: Store },
        { title: 'Payments', href: '/settings/payments', icon: CreditCard },
        { title: 'Discount codes', href: '/settings/discounts', icon: TicketPercent },
        { title: 'Chat links', href: '/settings/chat-links', icon: Link2 },
        { title: 'Channels', href: '/settings/channels', icon: Radio, count: inboxes?.length },
        { title: 'Team', href: '/settings/team', icon: Users, count: users?.length },
        { title: 'Assignment & hours', href: '/settings/routing', icon: Clock },
        ...(canManage
          ? [
              { title: 'Changes', href: '/settings/changes', icon: History },
              { title: 'Audit log', href: '/settings/audit-log', icon: ScrollText },
            ]
          : []),
      ],
    },
    {
      title: 'Replies',
      items: [
        { title: 'Saved replies', href: '/settings/saved-replies', icon: Zap, count: replies?.length },
        {
          title: 'WhatsApp templates',
          href: '/settings/templates',
          icon: FileText,
          count: templates?.items.length,
        },
        { title: 'Comment replies', href: '/settings/comments', icon: MessageSquareReply },
        { title: 'Labels', href: '/settings/labels', icon: Tag, count: labels?.length },
        { title: 'Customer fields', href: '/settings/customer-fields', icon: TextCursorInput, count: fields?.length },
      ],
    },
    {
      title: 'AI',
      items: [{ title: 'Models, keys & usage', href: '/settings/ai-model', icon: Cpu }],
    },
    {
      title: 'Connect',
      items: [
        { title: 'Connectors', href: '/settings/connectors', icon: Plug },
        { title: 'Telegram', href: '/settings/telegram', icon: Send },
        { title: 'Claude & ChatGPT', href: '/settings/ai-apps', icon: Bot },
      ],
    },
    {
      title: 'You',
      items: [
        { title: 'Profile', href: '/settings/profile', icon: CircleUser },
        { title: 'Notifications', href: '/settings/notifications', icon: Bell },
        { title: 'Appearance', href: '/settings/appearance', icon: Palette },
      ],
    },
    // Install health, for whoever runs the shop; it flags itself when something is wrong.
    ...(canManage
      ? [
          {
            title: 'Advanced',
            items: [
              {
                title: 'System',
                href: '/settings/system',
                icon: Activity,
                alert: system?.checks.some((c) => c.status === 'error'),
              },
            ],
          },
        ]
      : []),
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px] md:flex-row md:overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-4 pt-4 pb-1 md:hidden">
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-foreground">Settings</h1>
        {/* The phone tab bar has no room for Reports, so it lives here. */}
        <Link
          to="/reports"
          className="flex h-9 items-center gap-1.5 rounded-full border px-3 font-medium text-foreground"
        >
          <ChartColumn className="size-4" />
          Reports
        </Link>
      </div>
      <aside className="sticky top-0 z-10 shrink-0 bg-background md:static md:flex md:w-58 md:flex-col md:overflow-y-auto md:border-e">
        {/* The same bar as every page's title (PageHeader), above the section list. */}
        <div className="hidden h-12 shrink-0 items-center border-b px-4 md:flex">
          <h1 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">Settings</h1>
        </div>
        <div className="md:px-3 md:py-3">
          <SidebarNav sections={sections} />
        </div>
      </aside>
      <main className="min-w-0 flex-1 md:overflow-y-auto">
        <div
          className={cn(
            'flex flex-col gap-5.5 px-4 pt-2 pb-6 md:px-10 md:pt-6.5 md:pb-16',
            wide ? 'max-w-300' : 'max-w-215',
          )}
        >
          <Outlet />
        </div>
      </main>
    </div>
  )
}
