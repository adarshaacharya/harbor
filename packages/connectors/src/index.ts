export { logCatalogEvent } from './activity.ts'
/**
 * Connectors that bring a shop's data in from where it already lives (Google Sheets today; WooCommerce and Shopify
 * next) and keep it in sync both ways. MCP servers, which give the assistant extra tools, live in @omni/ai instead.
 */
export { ConnectorProblem } from './errors.ts'
export {
  exchangeGoogleCode,
  googleAuthUrl,
  googlePickerConfig,
  googleReady,
  googleRedirectUri,
  revokeGoogle,
} from './google-sheets/auth.ts'
export { previewGoogleSheet, previewSheetLink, readSourceRows } from './google-sheets/read.ts'
export { ORDER_COLUMNS, orderRow, pushOrder, stockUpdates } from './google-sheets/write-back.ts'
export { fetchImage, fetchImages } from './images.ts'
export { assertPublicUrl, fetchPublic, isPrivateAddress, UnsafeUrlError } from './net.ts'
export { fetchSheetLink } from './sheet-link.ts'
export { refreshStoreStock, syncCatalog, syncWooProduct } from './sync.ts'
export { type WooCredentials, type WooStore, wooBaseUrl, wooFetch } from './woocommerce/api.ts'
export { previewWooStore, readWooCatalog } from './woocommerce/catalog.ts'
export { hasWooStore, wooCheckout, wooCoupon } from './woocommerce/checkout.ts'
export { findWooOrder, type StoreOrderView } from './woocommerce/orders.ts'
export { addWooWebhooks, removeWooWebhooks, verifyWooSignature } from './woocommerce/webhooks.ts'
