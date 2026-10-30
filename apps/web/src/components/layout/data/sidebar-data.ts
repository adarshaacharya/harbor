import {
  Activity,
  Bot,
  ChartColumn,
  GraduationCap,
  Inbox,
  Megaphone,
  Package,
  Settings,
  ShoppingBag,
  Users,
} from 'lucide-react'
import type { SidebarData } from '../types'

export const sidebarData: SidebarData = {
  navGroups: [
    {
      title: '',
      items: [
        { title: 'Inbox', url: '/inbox', icon: Inbox },
        { title: 'AI’s day', url: '/ai-day', icon: Activity },
        { title: 'Orders', url: '/orders', icon: ShoppingBag },
        { title: 'Products', url: '/products', icon: Package },
        { title: 'Customers', url: '/customers', icon: Users },
        { title: 'Broadcasts', url: '/broadcasts', icon: Megaphone },
        { title: 'Autopilot', url: '/autopilot', icon: Bot },
        { title: 'Train', url: '/train', icon: GraduationCap },
        { title: 'Reports', url: '/reports', icon: ChartColumn },
      ],
    },
  ],
  footerItems: [{ title: 'Settings', url: '/settings', icon: Settings }],
}
