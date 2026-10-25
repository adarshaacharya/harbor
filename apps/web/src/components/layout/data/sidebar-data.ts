import {
  Bell,
  Inbox,
  Monitor,
  Package,
  Palette,
  Radio,
  Settings,
  ShoppingBag,
  UserCog,
  Users,
  Wrench,
  Zap,
} from 'lucide-react'
import type { SidebarData } from '../types'

export const sidebarData: SidebarData = {
  teams: [
    {
      name: 'Omnichannel',
      logo: Zap,
      plan: 'Self-hosted',
    },
  ],
  navGroups: [
    {
      title: 'General',
      items: [
        {
          title: 'Inbox',
          url: '/inbox',
          icon: Inbox,
        },
        {
          title: 'Orders',
          url: '/orders',
          icon: ShoppingBag,
        },
        {
          title: 'Products',
          url: '/products',
          icon: Package,
        },
      ],
    },
    {
      title: 'Other',
      items: [
        {
          title: 'Settings',
          icon: Settings,
          items: [
            {
              title: 'Profile',
              url: '/settings',
              icon: UserCog,
            },
            {
              title: 'Account',
              url: '/settings/account',
              icon: Wrench,
            },
            {
              title: 'Channels',
              url: '/settings/channels',
              icon: Radio,
            },
            {
              title: 'Team',
              url: '/settings/team',
              icon: Users,
            },
            {
              title: 'Appearance',
              url: '/settings/appearance',
              icon: Palette,
            },
            {
              title: 'Notifications',
              url: '/settings/notifications',
              icon: Bell,
            },
            {
              title: 'Display',
              url: '/settings/display',
              icon: Monitor,
            },
          ],
        },
      ],
    },
  ],
}
