import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { mcp } from '@better-auth/mcp'
import { eq, getDb, inShop, schema, workspaceSettings } from '@omni/db'
import { emailConfigured, env } from '@omni/env'
import type { ShopRole, ShopSummary } from '@omni/shared'
import type { AppAbility } from '@omni/shared/ability'
import { ac, roles, shopAc, shopRoles } from '@omni/shared/permissions'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { jwt } from 'better-auth/plugins'
import { admin } from 'better-auth/plugins/admin'
import { organization } from 'better-auth/plugins/organization'
import { sendMail } from './mail.ts'

const db = getDb()
/** Teammates just added by email, by address: their password link reads as an invite to this shop. */
export const invites = new Map<string, string>()
const countUsers = () => db.$count(schema.users)

const SELF_PROTECTED = new Set(['/admin/set-role', '/admin/ban-user', '/admin/remove-user'])

const production = env.NODE_ENV === 'production'
const publicUrl = env.PUBLIC_URL
// Where the web app's pages live: the same server in production, the Vite dev server in development.
export const appUrl = production ? publicUrl : 'http://localhost:5173'

export const auth = betterAuth({
  appName: 'Omnichannel',
  baseURL: publicUrl,
  database: drizzleAdapter(db, { provider: 'pg', usePlural: true, schema }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    // Password links need the install's email; without it an admin sets passwords from Settings → Team.
    ...(emailConfigured && {
      resetPasswordTokenExpiresIn: 60 * 60 * 24,
      sendResetPassword: async ({ user, url }) => {
        const shop = invites.get(user.email)
        invites.delete(user.email)
        await sendMail(
          shop
            ? {
                to: user.email,
                subject: `You're invited to ${shop}`,
                lines: [`Hi ${user.name},`, `You've been added to ${shop}. Choose a password to sign in.`],
                action: { label: 'Choose a password', url },
              }
            : {
                to: user.email,
                subject: 'Reset your password',
                lines: [`Hi ${user.name},`, 'Use this link to choose a new password. It works for 24 hours.'],
                action: { label: 'Choose a new password', url },
              },
        )
      },
      // Choosing a password from the link replaces any temporary one.
      onPasswordReset: async ({ user }) => {
        await db.update(schema.users).set({ mustChangePassword: false }).where(eq(schema.users.id, user.id))
      },
    }),
  },
  user: {
    additionalFields: {
      mustChangePassword: { type: 'boolean', defaultValue: false, input: false },
      emailAlerts: { type: 'boolean', defaultValue: true, input: true, required: false },
    },
  },
  // The Vite dev server proxies the API, so its origin must be trusted in development.
  trustedOrigins: production ? [publicUrl] : [publicUrl, 'http://localhost:5173'],
  plugins: [
    admin({ ac, roles, defaultRole: 'agent', adminRoles: ['admin'] }),
    // Sign-in for outside AI apps (Claude, ChatGPT) connecting to /mcp: OAuth 2.1 with the shop picked on
    // our consent page. The token carries that shop and whether changes were allowed.
    jwt(),
    mcp({
      loginPage: `${appUrl}/sign-in`,
      consentPage: `${appUrl}/connect`,
      resource: `${publicUrl}/mcp`,
      scopes: ['openid', 'profile', 'offline_access', 'shop:read', 'shop:write'],
      postLogin: {
        page: `${appUrl}/connect`,
        shouldRedirect: () => false,
        // The consent page makes the chosen shop the active one right before approving.
        consentReferenceId: ({ session }) =>
          (session as { activeOrganizationId?: string | null }).activeOrganizationId ?? undefined,
      },
      customAccessTokenClaims: ({ referenceId }) => (referenceId ? { shop: referenceId } : {}),
      // Apps that don't publish a client metadata document yet register themselves (RFC 7591). They still
      // need a teammate to sign in and approve on the consent page.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
    }),
    cimd({ fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28' }),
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
      if (ctx.path === '/sign-up/email') {
        const first = (await countUsers()) === 0
        if (!first && !env.ALLOW_SIGNUP) {
          throw new APIError('FORBIDDEN', { message: 'Sign-up is closed. Ask an admin to add you.' })
        }
        // OWNER_EMAIL reserves a fresh install for its owner, so a stranger can't claim it first.
        const email = String(ctx.body?.email ?? '')
          .trim()
          .toLowerCase()
        if (first && env.OWNER_EMAIL && email !== env.OWNER_EMAIL.toLowerCase()) {
          throw new APIError('FORBIDDEN', { message: 'This install is set up for a different owner email.' })
        }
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
