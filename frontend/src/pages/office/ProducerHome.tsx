import { Boxes } from 'lucide-react'
import { useMe } from '../../auth/auth'
import { NavTile, PageHeader } from '../../components/layout'

export default function ProducerHome() {
  const { data: me } = useMe()
  return (
    <>
      <PageHeader title={`שלום, ${me?.full_name ?? ''}`} subtitle="ייצור ומלאי" />
      <div className="grid gap-4 md:grid-cols-2">
        <NavTile to="/inventory/materials" icon={<Boxes className="size-6" />} title="התראות מלאי" description="חומרים והכמות במחסן" />
      </div>
    </>
  )
}
