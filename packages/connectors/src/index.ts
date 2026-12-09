export { logCatalogEvent } from './activity.ts'
export { findLeftCarts, recordLeftCarts } from './carts.ts'
/**
 * Connectors that bring a shop's data in from where it already lives (Google Sheets today; WooCommerce and Shopify
 * next) and keep it in sync both ways. MCP servers, which give the assistant extra tools, live in @harbor/ai instead.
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
export { SHOPIFY_API_VERSION, type ShopifyStore, shopifyDomain, shopifyQuery, shopifyShop } from './shopify/api.ts'
export type { LeftCart } from './shopify/carts.ts'
export { previewShopifyStore, readShopifyCatalog } from './shopify/catalog.ts'
export { shopifyCheckout, shopifyCoupon } from './shopify/checkout.ts'
export { findShopifyOrder, pushShopifyOrder } from './shopify/orders.ts'
export {
  addShopifyWebhooks,
  productOfInventoryItem,
  removeShopifyWebhooks,
  shopifyOrderVisitor,
  verifyShopifySignature,
} from './shopify/webhooks.ts'
export {
  activeStore,
  findStoreOrder,
  hasOnlineStore,
  type StoreFeature,
  storeCheckout,
  storeCoupon,
  storeCreateReturn,
  storeDeliveryReadable,
  storeDeliveryZones,
  storeOrderLines,
  storeReceiveReturn,
  storeRefund,
} from './store.ts'
export { refreshStoreStock, STORE_KINDS, syncCatalog, syncStoreProduct } from './sync.ts'
export { type WooCredentials, type WooStore, wooBaseUrl, wooFetch } from './woocommerce/api.ts'
export { previewWooStore, readWooCatalog } from './woocommerce/catalog.ts'
export { hasWooStore, wooCheckout, wooCoupon } from './woocommerce/checkout.ts'
export { findWooOrder, type StoreOrderView, wooOrderWithKey, wooRefund } from './woocommerce/orders.ts'
export { type DeliveryZone, wooDeliveryZones } from './woocommerce/shipping.ts'
export { addWooWebhooks, removeWooWebhooks, verifyWooSignature } from './woocommerce/webhooks.ts'
