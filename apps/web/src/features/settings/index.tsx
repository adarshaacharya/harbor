import { Outlet } from '@tanstack/react-router'
import { Palette, Radio, Tag, Users, Zap } from 'lucide-react'
import { PageHeader } from '@/components/layout/page-header'
import { SidebarNav } from './components/sidebar-nav'

const sections = [
  {
    title: 'Workspace',
    items: [
      { title: 'Channels', href: '/settings/channels', icon: Radio },
      { title: 'Team', href: '/settings/team', icon: Users },
      { title: 'Labels', href: '/settings/labels', icon: Tag },
      { title: 'Saved replies', href: '/settings/saved-replies', icon: Zap },
    ],
  },
  {
    title: 'You',
    items: [{ title: 'Appearance', href: '/settings/appearance', icon: Palette }],
  },
]

export function Settings() {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="shrink-0 border-b md:w-52 md:border-e md:border-b-0">
          <SidebarNav sections={sections} />
        </aside>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-8 md:py-8">
            <Outlet />
          </div>
        </main>
      </div>
    </>
  )
}
