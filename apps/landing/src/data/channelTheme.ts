// How each channel's own app looks from the customer's side, for the phone mockups on the channel pages.
// The customer's messages sit on the right ("me"), the shop's on the left ("them").
export type ChannelTheme = 'whatsapp' | 'instagram' | 'messenger'

export const theme: Record<ChannelTheme, { screen: string; head: string; me: string; them: string; chip: string }> = {
  whatsapp: {
    screen: 'bg-[#efeae2]',
    head: 'bg-[#008069] text-white',
    me: 'self-end rounded-lg rounded-tr-none bg-[#d9fdd3] text-[#111b21] shadow-sm',
    them: 'self-start rounded-lg rounded-tl-none bg-white text-[#111b21] shadow-sm',
    chip: 'bg-white text-[#027eb5] shadow-sm',
  },
  instagram: {
    screen: 'bg-white',
    head: 'bg-white text-ink border-b border-line',
    me: 'self-end rounded-[20px] bg-[#3797f0] text-white',
    them: 'self-start rounded-[20px] bg-[#efefef] text-[#111]',
    chip: 'border border-[#dbdbdb] bg-white text-[#111]',
  },
  messenger: {
    screen: 'bg-white',
    head: 'bg-white text-ink border-b border-line',
    me: 'self-end rounded-[18px] bg-[#0084ff] text-white',
    them: 'self-start rounded-[18px] bg-[#f0f0f0] text-[#050505]',
    chip: 'border border-[#0084ff] bg-white text-[#0084ff]',
  },
}

// Every channel page links to the others at the bottom.
export const channelPages = [
  { slug: 'whatsapp', name: 'WhatsApp', brand: 'whatsapp' },
  { slug: 'instagram', name: 'Instagram', brand: 'instagram' },
  { slug: 'messenger', name: 'Messenger', brand: 'messenger' },
  { slug: 'email', name: 'Email', brand: 'gmail' },
  { slug: 'website-chat', name: 'Website chat', icon: 'globe' },
]
