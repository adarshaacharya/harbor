/**
 * Text written for the AI as well as the owner (a skill's "when", a ready-made skill's steps) can name a tool in
 * brackets, "(check-orders)", so the AI knows which to use. Owners see it without them.
 */
export const ownerText = (text: string) => text.replace(/\s*\([a-z]+(?:-[a-z]+)+\)/g, '')
