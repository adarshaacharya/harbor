import { createAccessControl } from 'better-auth/plugins/access'
import { adminAc, defaultStatements, userAc } from 'better-auth/plugins/admin/access'

// Two roles: admins manage the team and settings, agents work the inbox.
// Shared by the server's admin plugin and the web client so role names stay in sync.
export const ac = createAccessControl(defaultStatements)
export const roles = {
  admin: ac.newRole({ ...adminAc.statements }),
  agent: ac.newRole({ ...userAc.statements }),
}
export type Role = keyof typeof roles
export const ROLES = Object.keys(roles) as Role[]
