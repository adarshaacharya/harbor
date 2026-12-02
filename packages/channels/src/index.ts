export {
  cleanEmailText,
  createEmailAdapter,
  type EmailAccount,
  type FetchedEmail,
  fetchNewEmails,
  type MailboxState,
  verifyEmailAccount,
} from './email.ts'
export * from './meta-accounts.ts'
export { createMetaMessagingAdapter, type MetaMessagingConfig } from './meta-messaging.ts'
export { metaSignatureValid } from './meta-signature.ts'
export * from './telegram.ts'
export * from './types.ts'
export {
  createWhatsAppAdapter,
  createWhatsAppTemplates,
  isUserId,
  type RemoteTemplate,
  type WhatsAppConfig,
} from './whatsapp.ts'
export { gotWorse, whatsappHealth } from './whatsapp-health.ts'
export { createWidgetAdapter } from './widget.ts'
