import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useFeedback } from '../../components/feedback'
import { PageHeader } from '../../components/layout'
import { DataTable } from '../../components/table'
import { Alert, Button, Card, EmptyState, SelectInput, Spinner, TextInput } from '../../components/ui'
import { ApiError, api, errorMessage } from '../../lib/api'
import { formatNumber } from '../../lib/format'
import { options, unitLabel } from '../../lib/labels'
import type { Material, MaterialUnit } from '../../lib/types'

export default function MaterialsPage() {
  const [editing, setEditing] = useState<Material | 'new' | null>(null)
  const queryClient = useQueryClient()
  const { confirm, alert, toast } = useFeedback()
  const materials = useQuery({ queryKey: ['materials'], queryFn: () => api.get<Material[]>('/materials') })

  if (editing) return <MaterialForm material={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />

  const remove = async (m: Material) => {
    if (!(await confirm({ title: 'אישור מחיקה', message: `האם אתה בטוח שברצונך למחוק את ${m.name}?`, tone: 'warning', confirmLabel: 'מחיקה' }))) return
    try {
      await api.delete(`/materials/${m.id}`)
      await queryClient.invalidateQueries({ queryKey: ['materials'] })
      await queryClient.invalidateQueries({ queryKey: ['scents'] })
      toast('חומר נמחק בהצלחה.')
    } catch (error) {
      await alert({ title: 'לא ניתן למחוק', message: errorMessage(error), tone: 'warning' })
    }
  }

  const rows = materials.data ?? []
  return (
    <>
      <PageHeader
        title="ניהול חומרים"
        back="/inventory"
        actions={
          <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
            חומר חדש
          </Button>
        }
      />
      {materials.isPending ? (
        <Spinner />
      ) : materials.isError ? (
        <Alert>{errorMessage(materials.error)}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState>אין חומרים</EmptyState>
      ) : (
        <DataTable
          rows={rows}
          rowKey={(m) => m.id}
          columns={[
            { key: 'name', header: 'שם', primary: true, render: (m) => m.name },
            { key: 'qty', header: 'כמות במחסן', render: (m) => formatNumber(m.quantity_on_hand) },
            { key: 'unit', header: 'יחידת מידה', render: (m) => unitLabel[m.unit] },
          ]}
          actions={(m) => (
            <>
              <Button size="sm" variant="secondary" onClick={() => setEditing(m)}>
                עריכה
              </Button>
              <Button size="sm" variant="danger" onClick={() => void remove(m)}>
                מחיקה
              </Button>
            </>
          )}
        />
      )}
    </>
  )
}

function MaterialForm({ material, onDone }: { material: Material | null; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { toast } = useFeedback()
  const [name, setName] = useState(material?.name ?? '')
  const [quantity, setQuantity] = useState(material?.quantity_on_hand ?? '0')
  const [unit, setUnit] = useState<MaterialUnit>(material?.unit ?? 'liters')
  const save = useMutation({
    mutationFn: () => {
      // Fields this screen does not edit keep their stored values (new materials are scents)
      const body = {
        category: material?.category ?? 'scent',
        safe_minimum_stock: material?.safe_minimum_stock ?? '0',
        safe_maximum_stock: material?.safe_maximum_stock ?? '1000',
        alert_threshold_first_warning: material?.alert_threshold_first_warning ?? 25,
        alert_threshold_urgent: material?.alert_threshold_urgent ?? 10,
        name,
        quantity_on_hand: quantity,
        unit,
      }
      return material ? api.put<Material>(`/materials/${material.id}`, body) : api.post<Material>('/materials', body)
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['materials'] })
      await queryClient.invalidateQueries({ queryKey: ['scents'] })
      toast(material ? 'חומר עודכן בהצלחה.' : 'חומר נוצר בהצלחה.')
      onDone()
    },
  })
  const fields = save.error instanceof ApiError ? save.error.fields : {}

  return (
    <>
      <PageHeader title={material ? `עריכת ${material.name}` : 'חומר חדש'} />
      <form
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          save.mutate()
        }}
        className="max-w-xl"
      >
        <Card>
          <div className="grid gap-4">
            {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
            <TextInput label="שם" required value={name} onChange={(e) => setName(e.target.value)} error={fields.name} maxLength={50} />
            <TextInput label="כמות במחסן" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} error={fields.quantity_on_hand} />
            <SelectInput label="יחידת מידה" value={unit} onChange={(e) => setUnit(e.target.value as MaterialUnit)} options={options(unitLabel)} />
          </div>
        </Card>
        <div className="mt-4 flex gap-3">
          <Button type="submit" size="lg" loading={save.isPending}>
            שמירה
          </Button>
          <Button variant="neutral" size="lg" onClick={onDone}>
            ביטול
          </Button>
        </div>
      </form>
    </>
  )
}
