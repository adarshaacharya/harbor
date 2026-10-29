import { useQuery } from '@tanstack/react-query'
import { Link, Outlet } from '@tanstack/react-router'
import {
  Activity,
  Bell,
  BookOpen,
  Bot,
  ChartColumn,
  CircleUser,
  Clock,
  Cpu,
  CreditCard,
  FileText,
  MessageSquareReply,
  Palette,
  Plug,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
  Store,
  Tag,
  Users,
  Workflow,
  Zap,
} from 'lucide-react'
import { useAbility } from '@/hooks/use-ability'
import {
  cannedResponsesQuery,
  inboxesQuery,
  knowledgeQuery,
  labelsQuery,
  systemQuery,
  templatesQuery,
  usersQuery,
} from '@/lib/api'
import { SidebarNav } from './components/sidebar-nav'

export function Settings() {
  const { data: inboxes } = useQuery(inboxesQuery)
  const { data: users } = useQuery(usersQuery)
  const { data: labels } = useQuery(labelsQuery)
  const { data: replies } = useQuery(cannedResponsesQuery)
  const { data: templates } = useQuery(templatesQuery)
  const { data: knowledge } = useQuery(knowledgeQuery)
  const canManage = useAbility().can('update', 'Workspace')
  const { data: system } = useQuery({ ...systemQuery, enabled: canManage })
  const sections = [
    {
      title: 'Workspace',
      items: [
        { title: 'Shop', href: '/settings/shop', icon: Store },
        { title: 'Payments', href: '/settings/payments', icon: CreditCard },
        { title: 'Channels', href: '/settings/channels', icon: Radio, count: inboxes?.length },
        { title: 'Team', href: '/settings/team', icon: Users, count: users?.length },
        { title: 'Assignment & hours', href: '/settings/routing', icon: Clock },
        { title: 'Labels', href: '/settings/labels', icon: Tag, count: labels?.length },
        { title: 'Saved replies', href: '/settings/saved-replies', icon: Zap, count: replies?.length },
        { title: 'Templates', href: '/settings/templates', icon: FileText, count: templates?.items.length },
        { title: 'Comment replies', href: '/settings/comments', icon: MessageSquareReply },
        ...(canManage
          ? [
              {
                title: 'System',
                href: '/settings/system',
                icon: Activity,
                alert: system?.checks.some((c) => c.status === 'error'),
              },
            ]
          : []),
      ],
    },
    {
      title: 'AI',
      items: [
        { title: 'AI assistant', href: '/settings/ai', icon: Sparkles },
        { title: 'Playbooks', href: '/settings/playbooks', icon: Workflow },
        { title: 'AI tools', href: '/settings/ai-tools', icon: Plug },
        { title: 'Knowledge', href: '/settings/knowledge', icon: BookOpen, count: knowledge?.length },
        { title: 'AI permissions', href: '/settings/ai-permissions', icon: ShieldCheck },
        { title: 'Models, keys & usage', href: '/settings/ai-model', icon: Cpu },
        { title: 'Telegram assistant', href: '/settings/telegram', icon: Send },
        { title: 'MCP', href: '/settings/agents', icon: Bot },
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
      <aside className="sticky top-0 z-10 shrink-0 bg-background md:static md:flex md:w-58 md:flex-col md:gap-4.5 md:border-e md:px-3 md:py-5.5">
        <h1 className="hidden px-2.5 text-xl font-semibold tracking-[-0.015em] text-foreground md:block">Settings</h1>
        <SidebarNav sections={sections} />
      </aside>
      <main className="min-w-0 flex-1 md:overflow-y-auto">
        <div className="flex max-w-215 flex-col gap-5.5 px-4 pt-2 pb-6 md:px-10 md:pt-6.5 md:pb-16">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
