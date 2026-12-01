import { createEnv } from '@t3-oss/env-core'
import { z } from 'zod'

/**
 * Settings for the whole install, read once from the environment and checked at startup. Per-shop keys (AI
 * providers, channels) never live here: they are saved in Settings, encrypted, in the database.
 */

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true')

const base64Key = (name: string) =>
  z.string().refine((v) => Buffer.from(v.trim(), 'base64').length === 32, {
    message: `${name} must be 32 bytes in base64. Make one with: openssl rand -base64 32`,
  })

/** Groups that only work whole: set every variable in the group, or none of them. */
const GROUPS = {
  'File storage': ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'],
  Email: ['SMTP_URL', 'EMAIL_FROM'],
  'Google app': ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_API_KEY'],
} as const

/**
 * The public address a host gives the service, for when PUBLIC_URL isn't set: on Render, Railway and Fly the
 * address is only known once the service exists, so a one-click deploy can't type it in beforehand.
 */
function addressFromHost() {
  const { RENDER_EXTERNAL_URL, RAILWAY_PUBLIC_DOMAIN, FLY_APP_NAME } = process.env
  if (RENDER_EXTERNAL_URL) return RENDER_EXTERNAL_URL
  if (RAILWAY_PUBLIC_DOMAIN) return `https://${RAILWAY_PUBLIC_DOMAIN}`
  if (FLY_APP_NAME) return `https://${FLY_APP_NAME}.fly.dev`
  return undefined
}

export const env = createEnv({
  server: {
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

    // Required
    DATABASE_URL: z.url({ message: 'DATABASE_URL must be a postgres:// address' }),
    PUBLIC_URL: z.url({ message: 'PUBLIC_URL must be the address people open, e.g. https://inbox.example.com' }),
    BETTER_AUTH_SECRET: z
      .string()
      .min(32, 'BETTER_AUTH_SECRET must be at least 32 characters. Make one with: openssl rand -base64 32'),
    ENCRYPTION_KEY: base64Key('ENCRYPTION_KEY'),

    // Sandbox (the assistant's file jobs). Without the token the install runs without one. Docker Compose sets
    // the address; elsewhere (e.g. Railway) point it at the sandbox service.
    /** Shared with the sandbox service so only this app can run jobs there. */
    SANDBOX_TOKEN: z
      .string()
      .min(32, 'SANDBOX_TOKEN must be at least 32 characters. Make one with: openssl rand -base64 32')
      .optional(),
    SANDBOX_URL: z
      .url({ message: 'SANDBOX_URL must be a full address, e.g. http://sandbox:8000' })
      .default('http://127.0.0.1:8790'),

    // Server
    PORT: z.coerce.number().int().positive().default(3000),
    /** The least important log lines printed (and, inside AI runs, saved to Studio's Logs from warn up). */
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    /** Days of AI logs (traces, run records) kept for the inspector; older ones are cleared nightly. */
    AI_LOG_DAYS: z.coerce.number().int().min(1).max(3650).default(14),
    /** A separate Postgres for AI logs (traces, scores, feedback) on busy installs; the main database otherwise. */
    AI_LOG_DATABASE_URL: z.url({ message: 'AI_LOG_DATABASE_URL must be a postgres:// address' }).optional(),
    TRUST_PROXY: flag,
    ALLOW_SIGNUP: flag,
    /** Only this email can create the owner account on a fresh install. */
    OWNER_EMAIL: z.email({ message: 'OWNER_EMAIL must be an email address' }).optional(),

    // File storage: any S3-compatible service (Cloudflare R2, AWS S3, Backblaze B2, MinIO). Without it, files
    // are kept on disk in UPLOAD_DIR.
    S3_ENDPOINT: z
      .url({ message: 'S3_ENDPOINT must be a full address, e.g. https://<account>.r2.cloudflarestorage.com' })
      .optional(),
    S3_BUCKET: z.string().min(1).optional(),
    S3_REGION: z.string().min(1).default('auto'),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    UPLOAD_DIR: z.string().min(1).optional(),

    // Email the app sends itself (password resets, invites). Any SMTP server, Resend included.
    SMTP_URL: z
      .url({ message: 'SMTP_URL looks like smtps://user:password@smtp.example.com:465' })
      .refine((v) => /^smtps?:\/\//.test(v), 'SMTP_URL must start with smtp:// or smtps://')
      .optional(),
    EMAIL_FROM: z.string().min(3).optional(),

    // Meta (WhatsApp, Messenger, Instagram webhooks)
    META_APP_SECRET: z.string().min(1).optional(),
    META_VERIFY_TOKEN: z.string().min(1).optional(),
    META_GRAPH_VERSION: z.string().default('v25.0'),

    // Google app (Connect with Google for Sheets). Install-wide; each shop signs in with its own account.
    GOOGLE_CLIENT_ID: z
      .string()
      .regex(
        /^\d+-[\w-]+\.apps\.googleusercontent\.com$/,
        'GOOGLE_CLIENT_ID looks like 1234-abc.apps.googleusercontent.com',
      )
      .optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    GOOGLE_API_KEY: z.string().min(1).optional(),

    // Advanced
    PUSH_CONTACT: z.string().optional(),
    ENCRYPTION_KEYS_OLD: z.string().optional(),
    WEB_DIST: z.string().optional(),
    WIDGET_FILE: z.string().optional(),
    MIGRATIONS_DIR: z.string().optional(),
    TELEGRAM_API_URL: z.url().default('https://api.telegram.org'),
  },
  runtimeEnv: { ...process.env, PUBLIC_URL: process.env.PUBLIC_URL || addressFromHost() },
  emptyStringAsUndefined: true,
  createFinalSchema: (shape) =>
    z.object(shape).superRefine((values, ctx) => {
      const set = values as Record<string, unknown>
      for (const [group, names] of Object.entries(GROUPS)) {
        const missing = names.filter((n) => set[n] === undefined)
        if (missing.length && missing.length < names.length) {
          ctx.addIssue({
            code: 'custom',
            path: [missing[0] as string],
            message: `${group} needs ${missing.join(', ')} too (set all of ${names.join(', ')}, or none)`,
          })
        }
      }
    }),
  onValidationError: (issues) => {
    const lines = issues.map((i) => {
      const name = i.path?.map((p) => (typeof p === 'object' ? p.key : p)).join('.') ?? ''
      if (i.message.includes('received undefined')) return `  • ${name} is missing`
      return `  • ${i.message.includes(String(name)) || !name ? i.message : `${name}: ${i.message}`}`
    })
    console.error(`\nSome settings in .env are missing or wrong:\n${lines.join('\n')}\n\nSee .env.example.\n`)
    throw new Error('Invalid environment variables')
  },
})

/** The public address without a trailing slash, for building links. */
export const publicUrl = env.PUBLIC_URL.replace(/\/$/, '')

export const storageConfigured = Boolean(env.S3_BUCKET)
export const emailConfigured = Boolean(env.SMTP_URL)
export const sandboxConfigured = Boolean(env.SANDBOX_TOKEN)
