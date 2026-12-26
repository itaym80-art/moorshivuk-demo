import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from './ui'

/**
 * A list reordered by dragging the handle (mouse, touch or keyboard: focus the handle,
 * Space, arrows, Space) or with the up/down buttons.
 */
export function SortableList<T>({
  items,
  itemKey,
  itemLabel,
  onReorder,
  render,
  actions,
  firstNumber = 1,
}: {
  items: T[]
  itemKey: (item: T) => number
  /** Spoken name of the item, for the handle and the buttons */
  itemLabel: (item: T) => string
  onReorder: (items: T[]) => void
  render: (item: T, index: number) => ReactNode
  /** Extra buttons at the end of each row */
  actions?: (item: T, index: number) => ReactNode
  /** Number shown on the first row (e.g. after stops already done) */
  firstNumber?: number
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    // On a phone a short press-and-hold starts the drag, so the page still scrolls normally
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const ids = items.map(itemKey)

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    onReorder(arrayMove(items, ids.indexOf(Number(active.id)), ids.indexOf(Number(over.id))))
  }
  const move = (index: number, by: -1 | 1) => {
    const target = index + by
    if (target >= 0 && target < items.length) onReorder(arrayMove(items, index, target))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{
        screenReaderInstructions: { draggable: 'לגרירה: רווח, חצים להזזה, ורווח לשחרור.' },
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className="space-y-2">
          {items.map((item, i) => (
            <SortableRow key={itemKey(item)} id={itemKey(item)} label={itemLabel(item)} number={firstNumber + i}>
              <div className="min-w-0 flex-1">{render(item, i)}</div>
              <button type="button" aria-label={`הזזת ${itemLabel(item)} למעלה`} disabled={i === 0} onClick={() => move(i, -1)} className="rounded p-2 hover:bg-chip disabled:opacity-30">
                <ArrowUp className="size-4" />
              </button>
              <button
                type="button"
                aria-label={`הזזת ${itemLabel(item)} למטה`}
                disabled={i === items.length - 1}
                onClick={() => move(i, 1)}
                className="rounded p-2 hover:bg-chip disabled:opacity-30"
              >
                <ArrowDown className="size-4" />
              </button>
              {actions?.(item, i)}
            </SortableRow>
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  )
}

function SortableRow({ id, label, number, children }: { id: number; label: string; number: number; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx(
        'flex items-center gap-2 rounded-lg border border-line bg-white px-2 py-2',
        isDragging && 'relative z-10 shadow-lg ring-2 ring-accent',
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        aria-label={`גרירת ${label}`}
        className="cursor-grab touch-none rounded p-2 text-muted hover:bg-chip active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-5" />
      </button>
      <span className="w-6 shrink-0 text-center font-bold text-accent">{number}</span>
      {children}
    </li>
  )
}
