import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { mcp } from '@better-auth/mcp'
import { addFromLibrary } from '@harbor/ai'
import { addStarterAgents, eq, getDb, inShop, schema, workspaceSettings } from '@harbor/db'
import { emailConfigured, env } from '@harbor/env'
import { log } from '@harbor/log'
import { sendMail } from '@harbor/mail'
import type { ShopRole, ShopSummary } from '@harbor/shared'
import type { AppAbility } from '@harbor/shared/ability'
import { ac, roles, shopAc, shopRoles } from '@harbor/shared/permissions'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { jwt } from 'better-auth/plugins'
import { admin } from 'better-auth/plugins/admin'
import { emailOTP } from 'better-auth/plugins/email-otp'
import { organization } from 'better-auth/plugins/organization'
import { isSetupCode, ownerClaim } from './owner-claim.ts'

const db = getDb()
/** Teammates just added by email, by address: their password link reads as an invite to this shop. */
export const invites = new Map<string, string>()
const countUsers = () => db.$count(schema.users)

/**
 * A fresh install's first account that never confirmed its email (a typo, a lost link) would hold the install
 * forever. Signing up again replaces it, as long as it is still the only account and in no shop.
 */
async function dropUnconfirmedOwner() {
  if (!emailConfigured) return
  const people = await db
    .select({ id: schema.users.id, verified: schema.users.emailVerified })
    .from(schema.users)
    .limit(2)
  const [only] = people
  if (people.length !== 1 || !only || only.verified) return
  if (await db.$count(schema.members, eq(schema.members.userId, only.id))) return
  await db.delete(schema.users).where(eq(schema.users.id, only.id))
}

/** Only these email-code routes are open: sending a confirmation code and checking it. */
const CODE_ROUTES = new Set(['/email-otp/send-verification-otp', '/email-otp/verify-email'])
const isCodeRoute = (path: string) => path.startsWith('/email-otp/') || path.endsWith('/email-otp')

async function sendCode(email: string, code: string) {
  await sendMail({
    to: email,
    subject: `${code} is your confirmation code`,
    lines: ['Enter this code to confirm your email.'],
    code,
    note: "It works for 15 minutes. If you didn't ask for it, ignore this email.",
  })
}

const firstName = (name: string) => name.split(' ')[0] || 'there'

/** Tells someone their password changed, so a change they didn't make doesn't go unnoticed. */
export async function sendPasswordChanged(user: { email: string; name: string }) {
  if (!emailConfigured) return
  await sendMail({
    to: user.email,
    subject: 'Your password was changed',
    lines: [`Hi ${firstName(user.name)},`, 'The password for your account was just changed.'],
    action: { label: 'Reset your password', url: `${appUrl}/forgot-password` },
    note: "If this was you, there's nothing to do. If not, reset your password now.",
  }).catch((err) => log.error('[mail] password notice failed:', err))
}

const SELF_PROTECTED = new Set(['/admin/set-role', '/admin/ban-user', '/admin/remove-user'])

const production = env.NODE_ENV === 'production'
const publicUrl = env.PUBLIC_URL
// Where the web app's pages live: the same server in production, the Vite dev server in development.
export const appUrl = production ? publicUrl : 'http://localhost:5173'

export const auth = betterAuth({
  appName: 'Harbor',
  baseURL: publicUrl,
  database: drizzleAdapter(db, { provider: 'pg', usePlural: true, schema }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    // With the install's email set up, every account confirms its address before it can sign in. Without
    // it nothing can be confirmed, and an admin sets passwords from Settings → Team.
    requireEmailVerification: emailConfigured,
    ...(emailConfigured && {
      resetPasswordTokenExpiresIn: 60 * 60 * 24,
      sendResetPassword: async ({ user, url }) => {
        const shop = invites.get(user.email)
        invites.delete(user.email)
        await sendMail(
          shop
            ? {
                to: user.email,
                from: shop,
                subject: `You're invited to ${shop}`,
                lines: [
                  `Hi ${firstName(user.name)},`,
                  `You've been added to ${shop}'s team. Choose a password to sign in.`,
                ],
                action: { label: 'Join the team', url },
                note: 'This link works for 24 hours.',
              }
            : {
                to: user.email,
                subject: 'Reset your password',
                lines: [`Hi ${firstName(user.name)},`, 'Use the button below to choose a new password.'],
                action: { label: 'Choose a new password', url },
                note: "This link works for 24 hours. If you didn't ask for it, ignore this email.",
              },
        )
      },
      // Choosing a password from the link replaces any temporary one, and proves the address is theirs. Someone
      // who wasn't confirmed yet is a teammate accepting an invite, so there's no change to warn about.
      onPasswordReset: async ({ user }) => {
        await db
          .update(schema.users)
          .set({ mustChangePassword: false, emailVerified: true })
          .where(eq(schema.users.id, user.id))
        if (user.emailVerified) await sendPasswordChanged(user)
      },
    }),
  },
  ...(emailConfigured && {
    // New accounts confirm with a code (the email-code plugin below), typed in on the page they're on. This
    // link is for a changed address only.
    emailVerification: {
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60 * 24,
      sendVerificationEmail: async ({ user, url }) => {
        // A change of address sends the link to the new one, with `user.email` already the new address.
        const [saved] = await db
          .select({ email: schema.users.email })
          .from(schema.users)
          .where(eq(schema.users.id, user.id))
        const changing = saved && saved.email !== user.email
        await sendMail({
          to: user.email,
          subject: changing ? 'Confirm your new email' : 'Confirm your email',
          lines: changing
            ? [`Hi ${firstName(user.name)},`, 'Confirm this is your new email to finish the change.']
            : [`Hi ${firstName(user.name)},`, 'Confirm your email to start using your inbox.'],
          action: { label: 'Confirm email', url },
          note: 'This link works for 24 hours.',
        })
      },
    },
  }),
  user: {
    // A new address is confirmed twice: the old one approves the change, then the new one is confirmed.
    ...(emailConfigured && {
      changeEmail: {
        enabled: true,
        sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
          await sendMail({
            to: user.email,
            subject: 'Approve your email change',
            lines: [`Hi ${firstName(user.name)},`, `You asked to change your sign-in email to ${newEmail}.`],
            action: { label: 'Approve the change', url },
            note: "If you didn't ask for this, ignore this email and nothing changes.",
          })
        },
      },
    }),
    additionalFields: {
      mustChangePassword: { type: 'boolean', defaultValue: false, input: false },
      emailAlerts: { type: 'boolean', defaultValue: true, input: true, required: false },
    },
  },
  session: {
    additionalFields: {
      // Set by /api/secrets/confirm only, never from the browser.
      confirmedAt: { type: 'date', required: false, input: false },
    },
  },
  // Our own cookie names: browsers share cookies across every port of a host, so another Better Auth app on
  // localhost (or on the same domain) would otherwise overwrite or clear this one's session.
  advanced: { cookiePrefix: 'harbor' },
  // The Vite dev server proxies the API, so its origin must be trusted in development. `*.localhost` names reach the
  // same dev server with their own cookies, so a second account (the test owner) can stay signed in beside yours.
  trustedOrigins: production ? [publicUrl] : [publicUrl, 'http://localhost:5173', 'http://*.localhost:5173'],
  plugins: [
    // A 6-digit code confirms a new account's email right where they signed up or tried to sign in. Only
    // confirming is used: the plugin's code sign-in and password reset routes are closed in the hook below.
    // Always loaded so the auth types stay whole; without the install's email its routes are closed below.
    emailOTP({
      sendVerificationOnSignUp: emailConfigured,
      disableSignUp: true,
      otpLength: 6,
      expiresIn: 15 * 60,
      allowedAttempts: 5,
      storeOTP: 'hashed',
      sendVerificationOTP: async ({ email, otp, type }) => {
        if (type !== 'email-verification') return
        await sendCode(email, otp)
      },
    }),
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
        // The shop's settings start from its name, and its starter agents are added.
        afterCreateOrganization: async ({ organization: shop }) => {
          await inShop(shop.id, async () => {
            await db.insert(workspaceSettings).values({ name: shop.name }).onConflictDoNothing()
            // Marketing, Stock and Money agents, ready for the operations agent to hand work to.
            await addStarterAgents(db)
            // The one ability every shop needs from day one: knowing when to call a person.
            await addFromLibrary('call-a-person', '').catch((err) => log.warn('[shops] starter skill', err))
          })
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
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/change-password' && ctx.context.returned && !(ctx.context.returned instanceof Error)) {
        const session = ctx.context.session ?? (await getSessionFromCtx(ctx))
        if (session) await sendPasswordChanged(session.user)
      }
    }),
    // Public sign-up only exists to create the first admin (unless ALLOW_SIGNUP opens it, for a hosted
    // install where each person starts their own shop); teammates are added by a shop admin.
    before: createAuthMiddleware(async (ctx) => {
      if (isCodeRoute(ctx.path) && !(emailConfigured && CODE_ROUTES.has(ctx.path))) throw new APIError('NOT_FOUND')
      if (ctx.path === '/sign-up/email') {
        await dropUnconfirmedOwner()
        const first = (await countUsers()) === 0
        if (!first && !env.ALLOW_SIGNUP) {
          throw new APIError('FORBIDDEN', { message: 'Sign-up is closed. Ask an admin to add you.' })
        }
        // A fresh install is reserved for its owner, so a stranger can't claim it first (owner-claim.ts).
        const email = String(ctx.body?.email ?? '')
          .trim()
          .toLowerCase()
        if (first && ownerClaim === 'email' && email !== env.OWNER_EMAIL?.toLowerCase()) {
          throw new APIError('FORBIDDEN', { message: 'Use the email you gave when installing.' })
        }
        if (first && ownerClaim === 'code' && !isSetupCode(ctx.headers?.get('x-setup-code'))) {
          throw new APIError('FORBIDDEN', { message: 'Open your setup link to create the owner account.' })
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
    /** The sign-in this request came from (Better Auth session id). */
    sessionId: string
  }
}
export const needsSetup = async () => (await countUsers()) === 0
