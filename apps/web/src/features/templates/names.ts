/** "order_update_v2" → "Order update v2": WhatsApp template names as a shop owner reads them. */
export const templateLabel = (name: string) => {
  const words = name.replace(/[_-]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Labels for a template's numbered blanks; the first body blank is nearly always the customer's name. */
export const blankLabel = (part: 'header' | 'body', i: number) =>
  part === 'header' ? `Title blank ${i + 1}` : i === 0 ? 'Blank 1 (usually their name)' : `Blank ${i + 1}`
