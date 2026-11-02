import { AbilityBuilder, createMongoAbility, type MongoAbility } from '@casl/ability'

/**
 * What each role may do, written once and used by both the server (to refuse requests) and the web app
 * (to hide controls). Better Auth decides who you are; these rules decide what you can touch.
 */
export type Action = 'manage' | 'create' | 'read' | 'update' | 'delete' | 'assign'
export type Subject =
  | 'all'
  | 'Conversation'
  | 'Message'
  | 'Order'
  | 'Product'
  | 'Label'
  | 'CannedResponse'
  | 'Inbox'
  | 'Team'
  | 'Workspace'
  | 'Template'
  | 'Contact'
  | 'Broadcast'
  | 'Report'
  /** The Money page: owners and admins only. */
  | 'Money'
  | { __type: 'CannedResponse'; createdByUserId: string | null }

export type AppAbility = MongoAbility<[Action, Subject]>

/** `role` is the person's role in the current shop: owner, admin or agent. */
export type AbilityUser = { id: string; role?: string | null }

export function defineAbilityFor(user: AbilityUser | null | undefined): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility)

  if (user?.role === 'owner' || user?.role === 'admin') {
    can('manage', 'all')
  } else if (user) {
    // Agents work the inbox: reply, write notes, assign, resolve, approve orders and keep stock right.
    can(['read', 'update', 'assign'], 'Conversation')
    can(['read', 'create'], 'Message')
    can(['read', 'create', 'update'], 'Order')
    can(['read', 'update'], 'Product')
    can('read', ['Label', 'Inbox', 'Team', 'CannedResponse', 'Workspace', 'Template', 'Broadcast', 'Report'])
    can(['read', 'create', 'update'], 'Contact')
    can('create', 'CannedResponse')
    // Their own saved replies only.
    can(['update', 'delete'], 'CannedResponse', { createdByUserId: user.id })
  }

  return build({ detectSubjectType: (subject) => (typeof subject === 'string' ? subject : subject.__type) })
}
