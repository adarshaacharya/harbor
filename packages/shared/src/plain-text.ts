/**
 * Markdown as the words a person reads, for places that show one or two plain lines (the bell, pop-ups, push):
 * bold, italics, code marks and headings dropped, links turned into their words, blank lines closed up.
 */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])\*(?!\s)(.+?)\*(?=[\s).,!?:;]|$)/gm, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>)\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '· ')
    .replace(/\n{2,}/g, '\n')
    .trim()
}
