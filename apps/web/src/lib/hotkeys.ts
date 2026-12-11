import { defineAppHotkeys } from '@tanstack/react-hotkeys'

/**
 * Every app-wide keyboard shortcut, declared once. Components register the one they own with
 * `useHotkey(appHotkeys[id], …)`; the shortcuts sheet (`?`) lists them from here.
 */
export const appHotkeys = defineAppHotkeys({
  'search.open': { hotkey: 'Mod+K', meta: { name: 'Search', group: 'General' } },
  'sidebar.toggle': {
    hotkey: 'Mod+B',
    meta: { name: 'Show or hide the menu', group: 'General' },
    // Bold in text boxes keeps working; holding the keys doesn't flicker the menu.
    options: { ignoreInputs: true, requireReset: true },
  },
  'shortcuts.open': { hotkey: '?', meta: { name: 'Keyboard shortcuts', group: 'General' } },

  'go.home': { hotkey: ['G', 'H'], meta: { name: 'Home', group: 'Go to' } },
  'go.inbox': { hotkey: ['G', 'I'], meta: { name: 'Inbox', group: 'Go to' } },
  'go.orders': { hotkey: ['G', 'O'], meta: { name: 'Orders', group: 'Go to' } },
  'go.products': { hotkey: ['G', 'P'], meta: { name: 'Products', group: 'Go to' } },
  'go.customers': { hotkey: ['G', 'C'], meta: { name: 'Customers', group: 'Go to' } },
  'go.settings': { hotkey: ['G', 'S'], meta: { name: 'Settings', group: 'Go to' } },

  'list.next': { hotkey: { default: 'J', alternates: ['ArrowDown'] }, meta: { name: 'Next', group: 'Lists' } },
  'list.previous': { hotkey: { default: 'K', alternates: ['ArrowUp'] }, meta: { name: 'Previous', group: 'Lists' } },
  'list.close': { hotkey: 'Escape', meta: { name: 'Close', group: 'Lists' } },
})

declare module '@tanstack/react-hotkeys' {
  interface Register {
    appHotkeys: typeof appHotkeys
  }
}
