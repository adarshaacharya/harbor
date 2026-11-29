import {
  Activity,
  BrainCircuit,
  CalendarDays,
  ChartColumn,
  Images,
  Inbox,
  ListChecks,
  Megaphone,
  MessageSquareText,
  Package,
  Repeat,
  ScanSearch,
  Settings,
  ShoppingBag,
  Sunrise,
  Target,
  Users,
  Wallet,
} from 'lucide-react'
import type { SidebarData } from '../types'

export const sidebarData: SidebarData = {
  navGroups: [
    {
      title: '',
      items: [
        // Everything waiting for a person, ranked, and how the shop did since yesterday.
        { title: 'Today', url: '/today', icon: Sunrise },
        { title: 'Inbox', url: '/inbox', icon: Inbox },
        // The owner's own assistant (customers' chats are in Inbox). Desktop opens it from Ask in the top bar.
        { title: 'Assistant', url: '/assistant', icon: MessageSquareText, phoneOnly: true },
        { title: 'Orders', url: '/orders', icon: ShoppingBag },
        // Only for shops with a service customers book a time for.
        { title: 'Bookings', url: '/bookings', icon: CalendarDays, needs: 'services' },
        { title: 'Products', url: '/products', icon: Package },
        { title: 'Customers', url: '/customers', icon: Users },
        { title: 'Money', url: '/money', icon: Wallet, can: ['read', 'Money'] },
      ],
    },
    {
      title: 'AI',
      items: [
        { title: 'Agents', url: '/agents', icon: BrainCircuit },
        // What the agents are doing: background jobs and routine runs, live.
        { title: 'Tasks', url: '/tasks', icon: ListChecks },
        // Every AI chat checked: what went wrong, by agent and skill, and the fixes (Manifest's Auditor).
        { title: 'Inspector', url: '/inspector', icon: ScanSearch },
        { title: 'AI’s day', url: '/ai-day', icon: Activity },
        { title: 'Routines', url: '/routines', icon: Repeat },
      ],
    },
    {
      title: 'Grow',
      items: [
        { title: 'Posts', url: '/posts', icon: Images },
        { title: 'Broadcasts', url: '/broadcasts', icon: Megaphone },
        // Numbers the shop wants to reach by a date, and how far it got.
        { title: 'Targets', url: '/targets', icon: Target },
        { title: 'Reports', url: '/reports', icon: ChartColumn },
      ],
    },
  ],
  footerItems: [{ title: 'Settings', url: '/settings', icon: Settings }],
}
