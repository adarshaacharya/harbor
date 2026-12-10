import type { Action, Subject } from '@harbor/shared/ability'
import type { LinkProps } from '@tanstack/react-router'

type BaseNavItem = {
  title: string
  badge?: string
  icon?: React.ElementType
}

type NavLink = BaseNavItem & {
  url: LinkProps['to'] | (string & {})
  items?: never
  /** Shown only to people allowed to do this (e.g. owners and admins for Money). */
  can?: [Action, Subject]
  /** Shown only when the shop has it set up: services customers book (Bookings). */
  needs?: 'services'
  /** Only in the phone tab bar; desktop reaches it another way. */
  phoneOnly?: true
  /** Other pages this item stands for, so it shows as current there too (Marketing: Posts and Broadcasts). */
  also?: string[]
}

type NavCollapsible = BaseNavItem & {
  items: (BaseNavItem & { url: LinkProps['to'] | (string & {}) })[]
  url?: never
}

type NavItem = NavCollapsible | NavLink

type NavGroup = {
  title: string
  items: NavItem[]
}

type SidebarData = {
  navGroups: NavGroup[]
  /** Pinned to the bottom of the sidebar, above the user menu. */
  footerItems: NavLink[]
}

export type { NavCollapsible, NavGroup, NavItem, NavLink, SidebarData }
