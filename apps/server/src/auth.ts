import { getDb, inShop, schema, workspaceSettings } from '@omni/db'
import type { ShopRole, ShopSummary } from '@omni/shared'
import type { AppAbility } from '@omni/shared/ability'
import { ac, roles, shopAc, shopRoles } from '@omni/shared/permissions'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { admin } from 'better-auth/plugins/admin'
import { organization } from 'better-auth/plugins/organization'

const db = getDb()
const countUsers = () => db.$count(schema.users)

const SELF_PROTECTED = new Set(['/admin/set-role', '/admin/ban-user', '/admin/remove-user'])

const production = process.env.NODE_ENV === 'production'
const publicUrl = process.env.PUBLIC_URL ?? 'http://localhost:3000'

export const auth = betterAuth({
  appName: 'Omnichannel',
  baseURL: publicUrl,
  database: drizzleAdapter(db, { provider: 'pg', usePlural: true, schema }),
  emailAndPassword: { enabled: true, minPasswordLength: 10 },
  // The Vite dev server proxies the API, so its origin must be trusted in development.
  trustedOrigins: production ? [publicUrl] : [publicUrl, 'http://localhost:5173'],
  plugins: [
    admin({ ac, roles, defaultRole: 'agent', adminRoles: ['admin'] }),
    // Shops. Anyone signed in can start one; its team is added from Settings → Team.
    organization({
      ac: shopAc,
      roles: shopRoles,
      creatorRole: 'owner',
      allowUserToCreateOrganization: true,
      organizationLimit: 50,
      // Deleting a shop deletes all its chats, customers and orders; not offered until it can be undone.
      disableOrganizationDeletion: true,
      organizationHooks: {
        // The shop's settings start from its name.
        afterCreateOrganization: async ({ organization: shop }) => {
          await inShop(shop.id, () => db.insert(workspaceSettings).values({ name: shop.name }).onConflictDoNothing())
        },
      },
    }),
  ],
  databaseHooks: {
    user: {
      create: {
        // The first account on a fresh install becomes the admin.
        before: async (user) => ((await countUsers()) === 0 ? { data: { ...user, role: 'admin' } } : { data: user }),
      },
    },
  },
  hooks: {
    // Public sign-up only exists to create the first admin (unless ALLOW_SIGNUP opens it, for a hosted
    // install where each person starts their own shop); teammates are added by a shop admin.
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/sign-up/email' && process.env.ALLOW_SIGNUP !== 'true' && (await countUsers()) > 0) {
        throw new APIError('FORBIDDEN', { message: 'Sign-up is closed. Ask an admin to add you.' })
      }
      // Admins cannot demote, ban or remove themselves, so the workspace always keeps an admin.
      if (SELF_PROTECTED.has(ctx.path)) {
        const session = await getSessionFromCtx(ctx)
        if (session && ctx.body?.userId === session.user.id) {
          throw new APIError('FORBIDDEN', { message: 'You cannot change your own role or access.' })
        }
      }
    }),
  },
})

export type AuthSession = typeof auth.$Infer.Session
/** Hono context for routes behind requireSession: the signed-in teammate and what they may do. */
export type AuthEnv = {
  Variables: {
    /** `role` is their role in the current shop. */
    user: { id: string; name: string; email: string; role: ShopRole }
    ability: AppAbility
    /** The shop this request works in; unset only on the shop routes, for someone in no shop yet. */
    shop?: ShopSummary
    /** Every shop they belong to. */
    shops: ShopSummary[]
  }
}
export const needsSetup = async () => (await countUsers()) === 0
