import { createAccessControl } from 'better-auth/plugins/access'
import { adminAc, defaultStatements, userAc } from 'better-auth/plugins/admin/access'
import {
  memberAc,
  ownerAc,
  adminAc as shopAdminAc,
  defaultStatements as shopStatements,
} from 'better-auth/plugins/organization/access'

// Install-wide: the first account is the admin of the install. Shared by the server's admin plugin.
export const ac = createAccessControl(defaultStatements)
export const roles = {
  admin: ac.newRole({ ...adminAc.statements }),
  agent: ac.newRole({ ...userAc.statements }),
}
export type Role = keyof typeof roles
export const ROLES = Object.keys(roles) as Role[]

// Per shop: owners and admins manage the shop and its team, agents work the inbox.
export const shopAc = createAccessControl(shopStatements)
export const shopRoles = {
  owner: shopAc.newRole({ ...ownerAc.statements }),
  admin: shopAc.newRole({ ...shopAdminAc.statements }),
  agent: shopAc.newRole({ ...memberAc.statements }),
}
