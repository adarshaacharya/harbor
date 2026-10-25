import { getDb, schema } from '@omni/db'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { createAccessControl } from 'better-auth/plugins/access'
import { admin } from 'better-auth/plugins/admin'
import { adminAc, defaultStatements, userAc } from 'better-auth/plugins/admin/access'

// Two roles: admins manage the team and settings, agents work the inbox.
const ac = createAccessControl(defaultStatements)
export const roles = {
  admin: ac.newRole({ ...adminAc.statements }),
  agent: ac.newRole({ ...userAc.statements }),
}

const db = getDb()
const countUsers = () => db.$count(schema.users)

const production = process.env.NODE_ENV === 'production'
const publicUrl = process.env.PUBLIC_URL ?? 'http://localhost:3000'

export const auth = betterAuth({
  appName: 'Omnichannel',
  baseURL: publicUrl,
  database: drizzleAdapter(db, { provider: 'pg', usePlural: true, schema }),
  emailAndPassword: { enabled: true, minPasswordLength: 10 },
  // The Vite dev server proxies the API, so its origin must be trusted in development.
  trustedOrigins: production ? [publicUrl] : [publicUrl, 'http://localhost:5173'],
  plugins: [admin({ ac, roles, defaultRole: 'agent', adminRoles: ['admin'] })],
  databaseHooks: {
    user: {
      create: {
        // The first account on a fresh install becomes the admin.
        before: async (user) => ((await countUsers()) === 0 ? { data: { ...user, role: 'admin' } } : { data: user }),
      },
    },
  },
  hooks: {
    // Public sign-up only exists to create the first admin; teammates are added by an admin.
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/sign-up/email' && (await countUsers()) > 0) {
        throw new APIError('FORBIDDEN', { message: 'Sign-up is closed. Ask an admin to add you.' })
      }
    }),
  },
})

export type AuthSession = typeof auth.$Infer.Session
export const needsSetup = async () => (await countUsers()) === 0
