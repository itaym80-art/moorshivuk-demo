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
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from './ui'

export interface GridItem {
  id: string
  /** Spoken name, for the drag handle */
  label: string
  node: ReactNode
}

/**
 * A grid whose squares the user rearranges. Outside `editing` the squares work as usual; while
 * editing they do not open - drag one (mouse, a press-and-hold on a phone, or the keyboard: focus,
 * Space, arrows, Space) to where it should be. `order` is the ids in the order shown.
 */
export function SortableGrid({
  items,
  order,
  onReorder,
  editing,
  className,
}: {
  items: GridItem[]
  order: string[]
  onReorder: (order: string[]) => void
  editing: boolean
  className: string
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    // On a phone a short press-and-hold starts the drag, so the page still scrolls normally
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const byId = new Map(items.map((i) => [i.id, i]))
  const shown = order.map((id) => byId.get(id)).filter((i): i is GridItem => i !== undefined)

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    onReorder(arrayMove(order, order.indexOf(String(active.id)), order.indexOf(String(over.id))))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{ screenReaderInstructions: { draggable: 'לגרירה: רווח, חצים להזזה, ורווח לשחרור.' } }}
    >
      <SortableContext items={shown.map((i) => i.id)} strategy={rectSortingStrategy}>
        <div className={className}>
          {shown.map((item) => (
            <Square key={item.id} item={item} editing={editing} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  )
}

function Square({ item, editing }: { item: GridItem; editing: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !editing })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx('relative', isDragging && 'z-10 opacity-90 shadow-xl')}
      {...(editing ? { ...attributes, ...listeners, 'aria-label': `הזזת ${item.label}` } : {})}
    >
      {editing ? (
        <div
          className={cx(
            'cursor-grab touch-manipulation rounded-xl outline-2 outline-dashed outline-accent active:cursor-grabbing',
            isDragging && 'cursor-grabbing',
          )}
        >
          <span className="absolute -start-2 -top-2 z-10 rounded-full bg-white p-1 shadow ring-1 ring-accent" aria-hidden>
            <GripVertical className="size-4 text-accent" />
          </span>
          {/* Inert while arranging: a click or a press does not open the square */}
          <div inert className="pointer-events-none select-none">
            {item.node}
          </div>
        </div>
      ) : (
        item.node
      )}
    </div>
  )
}
