import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import { GripVertical, Plus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { cn } from '@/lib/utils'

type Row = { id: number; text: string }

const cleanOf = (rows: Row[]) => rows.map((r) => r.text.trim()).filter(Boolean)

/**
 * A list the owner edits one line at a time: an agent's steps, or when it hands over. Each line is its own row: drag
 * the grip (or Alt+↑/↓) to move it, × to remove it, Enter or "+ Add" for a new one. Empty lines are dropped on
 * change, so what the parent gets is always clean.
 */
export function StepsEditor({
  value,
  onChange,
  label,
  numbered = true,
  addLabel = 'Add step',
  placeholder,
  max = 20,
  disabled,
}: {
  value: string[]
  onChange: (next: string[]) => void
  /** Names each row for screen readers: "Step 2", "Reason 1". */
  label: string
  numbered?: boolean
  addLabel?: string
  placeholder?: string
  max?: number
  disabled?: boolean
}) {
  const next = useRef(value.length)
  const [rows, setRows] = useState<Row[]>(() => value.map((text, id) => ({ id, text })))
  // A new list from outside (Discard, or the saved one after Save) replaces the rows; the parent echoing back what
  // this editor sent doesn't, so a half-typed empty row stays put.
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (JSON.stringify(value) !== JSON.stringify(cleanOf(rows))) {
      setRows(value.map((text) => ({ id: next.current++, text })))
    }
  }
  const inputs = useRef(new Map<number, HTMLInputElement>())
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  )

  const update = (list: Row[], focus?: number) => {
    setRows(list)
    onChange(cleanOf(list))
    if (focus !== undefined) requestAnimationFrame(() => inputs.current.get(focus)?.focus())
  }
  const move = (from: number, to: number) => {
    if (to < 0 || to >= rows.length || from === to) return
    const list = [...rows]
    const [row] = list.splice(from, 1)
    if (row) list.splice(to, 0, row)
    update(list, row?.id)
  }
  const add = (at = rows.length) => {
    if (rows.length >= max) return
    const id = next.current++
    update([...rows.slice(0, at), { id, text: '' }, ...rows.slice(at)], id)
  }
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return
    move(
      rows.findIndex((r) => r.id === active.id),
      rows.findIndex((r) => r.id === over.id),
    )
  }

  return (
    <div className="overflow-hidden rounded-[10px] border">
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <ol>
          {rows.map((row, i) => (
            <StepRow
              key={row.id}
              row={row}
              index={i}
              label={`${label} ${i + 1}`}
              numbered={numbered}
              placeholder={placeholder}
              disabled={disabled}
              inputRef={(el) => (el ? inputs.current.set(row.id, el) : inputs.current.delete(row.id))}
              onText={(text) => update(rows.map((r) => (r.id === row.id ? { ...r, text } : r)))}
              onRemove={() => {
                const list = rows.filter((r) => r.id !== row.id)
                update(list, list[Math.max(0, i - 1)]?.id)
              }}
              onEnter={() => add(i + 1)}
              onMove={(by) => move(i, i + by)}
            />
          ))}
        </ol>
      </DndContext>
      {!disabled && (
        <button
          type="button"
          onClick={() => add()}
          disabled={rows.length >= max}
          className={cn(
            'flex w-full items-center gap-1.5 px-3 py-2 text-start text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground disabled:opacity-50',
            rows.length > 0 && 'border-t',
          )}
        >
          <Plus className="size-3.5" />
          {addLabel}
        </button>
      )}
    </div>
  )
}

function StepRow({
  row,
  index,
  label,
  numbered,
  placeholder,
  disabled,
  inputRef,
  onText,
  onRemove,
  onEnter,
  onMove,
}: {
  row: Row
  index: number
  label: string
  numbered: boolean
  placeholder?: string
  disabled?: boolean
  inputRef: (el: HTMLInputElement | null) => void
  onText: (text: string) => void
  onRemove: () => void
  onEnter: () => void
  onMove: (by: number) => void
}) {
  const drag = useDraggable({ id: row.id, disabled })
  const drop = useDroppable({ id: row.id })
  return (
    <li
      ref={drop.setNodeRef}
      className={cn(
        'group flex items-center gap-2 border-t bg-background px-2 py-1 first:border-t-0',
        drop.isOver && !drag.isDragging && 'bg-accent/60',
        drag.isDragging && 'relative z-10 shadow-md',
      )}
      style={drag.transform ? { transform: `translate3d(0, ${drag.transform.y}px, 0)` } : undefined}
    >
      {!disabled && (
        <button
          type="button"
          ref={drag.setNodeRef}
          {...drag.listeners}
          {...drag.attributes}
          aria-label={`Move ${label.toLowerCase()}`}
          className="flex size-6 shrink-0 cursor-grab items-center justify-center rounded-md text-faint-foreground hover:text-foreground active:cursor-grabbing"
        >
          <GripVertical className="size-3.5" />
        </button>
      )}
      {numbered && <span className="w-4 shrink-0 text-end text-muted-foreground tabular-nums">{index + 1}</span>}
      <input
        ref={inputRef}
        aria-label={label}
        value={row.text}
        maxLength={500}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            onEnter()
          } else if (e.altKey && e.key === 'ArrowUp') {
            e.preventDefault()
            onMove(-1)
          } else if (e.altKey && e.key === 'ArrowDown') {
            e.preventDefault()
            onMove(1)
          } else if (e.key === 'Backspace' && !row.text) {
            e.preventDefault()
            onRemove()
          }
        }}
        className="min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-1.5 text-foreground outline-none placeholder:text-muted-foreground focus:bg-accent/50"
      />
      {!disabled && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${label.toLowerCase()}`}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-faint-foreground opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      )}
    </li>
  )
}
