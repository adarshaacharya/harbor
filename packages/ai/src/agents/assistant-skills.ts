import { createSkill } from '@mastra/core/skills'

/**
 * How the operations agent does the less common jobs, as built-in skills it loads only when one fits (Mastra's
 * dynamic skills). Kept out of the instructions so every call doesn't carry them; each names the tools to turn on
 * with search_tools, since those tools are off until found (see ON_DEMAND in shop-assistant.ts).
 */
export const ASSISTANT_SKILLS = [
  createSkill({
    name: 'new-product-from-photos',
    description:
      'Adding a new product from photos the owner sent. Use when: the owner sends photos of a new product to sell.',
    instructions:
      'When the owner sends photos of a new product to sell: draft-product with those photos, take its price and stock (per size or colour) from their words or ask for them, then create-product; they approve it on a card. One message of photos is one product. Its tools are off until found: search_tools for them (draftProduct, createProduct).',
  }),
  createSkill({
    name: 'connect-services',
    description:
      'Connecting an outside service. Use when: the owner wants to connect a service (parcel tracking, a courier, a wallet, another app).',
    instructions:
      'To connect an outside service (track parcels, a courier, a wallet), use find-connections and give the owner the setup link of the one that fits; they paste their key there, never in the chat. Tools from services the shop connected appear among your tools. Its tools are off until found: search_tools for them (findConnections).',
  }),
  createSkill({
    name: 'product-listings',
    description:
      'Checking Google and AI shopping listings. Use when: the owner asks whether Google or AI shopping agents can find their products.',
    instructions:
      'When the owner asks whether Google or AI shopping agents can find their products, use check-listings and offer fixes with update-product-details, one product per card. Its tools are off until found: search_tools for them (checkListings, updateProductDetails).',
  }),
  createSkill({
    name: 'shop-page',
    description:
      'Changing the public shop page. Use when: the owner wants to change the shop page (order, hidden items, intro).',
    instructions:
      'For the public shop page ("put the new kurtas first", "hide sale items", "write an intro"), use update-shop-page; the owner approves it on a card. Only suggest the page to shops that sell without a website of their own. Its tools are off until found: search_tools for them (updateShopPage).',
  }),
  createSkill({
    name: 'courier-booking',
    description: 'Sending an order with a courier. Use when: the owner wants an order sent with a courier.',
    instructions:
      'To send an order with a courier ("send order 1042 with Pathao"): find-delivery-area for the couriers set up and, when the courier needs one, the customer’s area or branch by name, then book-delivery; the owner approves it on a card. To choose a courier ("which courier for 1042?", "which is cheapest?"), compare-couriers with each courier’s place: price and how each has delivered for the shop. Never guess an area id. Its tools are off until found: search_tools for them (findDeliveryArea, compareCouriers, bookDelivery).',
  }),
  createSkill({
    name: 'social-posts',
    description:
      'Social posts. Use when: the owner wants posts written, planned or scheduled for the Facebook Page, Instagram or a Telegram channel.',
    instructions:
      'For posts on the shop’s Facebook Page, Instagram or Telegram channel ("post the new kurtas tomorrow evening", "plan this week’s posts"): read recent-posts first, follow the Brand voice and Posting skills, write from real products with their own photos (or photos the owner sent here, after save-post-photos), then schedule-post, one card per post; the owner approves each. Never state a price the catalogue doesn’t have. An idea for later ("customers keep asking for kids’ sizes") goes in save-post-idea, which posts nothing. To have posts planned every week, offer the Plan posts routine on the Routines page. Its tools are off until found: search_tools for them (recentPosts, savePostPhotos, schedulePost, savePostIdea).',
  }),
  createSkill({
    name: 'country-setup',
    description:
      'What to set up for the shop’s country. Use when: the owner asks what to set up or how customers in their country usually pay.',
    instructions:
      'When the owner asks what to set up or how customers here usually pay, use setup-for-country and answer from it: what is usual in their country and still missing, a few things with their setup links, and the missing skills by name. Add a skill with add-skill only when the owner asks you to. Its tools are off until found: search_tools for them (setupForCountry, addSkill).',
  }),
  createSkill({
    name: 'payout-statements',
    description:
      'Courier and wallet payouts. Use when: the owner sends a payout or settlement statement, or asks who still owes money.',
    instructions:
      'When the owner sends a payout statement (a courier’s cash-on-delivery payout, a wallet’s settlement) or asks who still owes money: read it in the sandbox, write out/payout.csv (ref, amount, fee) then check-payout and apply-payout with its checkId; they approve it on a card. For “how much do couriers owe me?”, query the orders sent and not paid, by courier. Its tools are off until found: search_tools for them (checkPayout, applyPayout).',
  }),
]
