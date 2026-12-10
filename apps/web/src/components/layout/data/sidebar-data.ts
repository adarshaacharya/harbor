import {
  BrainCircuit,
  CalendarDays,
  ChartColumn,
  House,
  Inbox,
  ListChecks,
  Megaphone,
  MessageSquareText,
  Package,
  Repeat,
  ScanSearch,
  Settings,
  ShoppingBag,
  Users,
  Wallet,
} from 'lucide-react'
import type { SidebarData } from '../types'

export const sidebarData: SidebarData = {
  navGroups: [
    {
      title: '',
      items: [
        // What needs you, ranked, and what the AI and the shop did.
        { title: 'Home', url: '/home', icon: House },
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
        // How the AI is doing and what to fix: chats checked, tests, product search, results.
        { title: 'Review', url: '/review', icon: ScanSearch },
        { title: 'Routines', url: '/routines', icon: Repeat },
      ],
    },
    {
      title: 'Grow',
      items: [
        // Posting and broadcasting to customers; the page title switches between the two.
        { title: 'Marketing', url: '/posts', icon: Megaphone, also: ['/broadcasts'] },
        { title: 'Reports', url: '/reports', icon: ChartColumn },
      ],
    },
  ],
  footerItems: [{ title: 'Settings', url: '/settings', icon: Settings }],
}
