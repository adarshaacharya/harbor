import { Bell, Inbox, Monitor, Package, Palette, Settings, UserCog, Wrench, Zap } from 'lucide-react'
import type { SidebarData } from '../types'

export const sidebarData: SidebarData = {
  // Placeholder until auth (Better Auth) is wired in.
  user: {
    name: 'Workspace owner',
    email: 'owner@example.com',
    avatar: '',
  },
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
