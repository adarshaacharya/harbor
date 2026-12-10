import { AnimatePresence, motion } from 'motion/react'
import { useAiReplying } from '@/context/ai-replying'

/**
 * The AI's typing bubble at the foot of a chat while it writes a reply, where its message will land: three dots in
 * the AI's own bubble, the way the customer sees someone typing (WhatsApp, iMessage). Fades out as the reply arrives.
 */
export function AiWritingBubble({ conversationId, name }: { conversationId: string; name: string }) {
  const writing = useAiReplying(conversationId)
  return (
    <AnimatePresence initial={false}>
      {writing && (
        <motion.div
          key="writing"
          role="status"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="mb-3 flex flex-col items-end gap-1"
        >
          <span className="flex h-9 items-center gap-1 rounded-2xl rounded-br-md bg-sidebar px-3.5 ring-1 ring-border ring-inset">
            {[0, 1, 2].map((i) => (
              <motion.span
                key={i}
                className="size-1.5 rounded-full bg-muted-foreground"
                animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
                transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.16, ease: 'easeInOut' }}
              />
            ))}
          </span>
          <span className="shimmer px-1 text-[11px]">{name} is writing…</span>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
