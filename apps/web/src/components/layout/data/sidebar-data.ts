import { Inbox, Package, Settings, ShoppingBag } from 'lucide-react'
import type { SidebarData } from '../types'

export const sidebarData: SidebarData = {
  navGroups: [
    {
      title: '',
      items: [
        { title: 'Inbox', url: '/inbox', icon: Inbox },
        { title: 'Orders', url: '/orders', icon: ShoppingBag },
        { title: 'Products', url: '/products', icon: Package },
      ],
    },
  ],
  footerItems: [{ title: 'Settings', url: '/settings', icon: Settings }],
}
