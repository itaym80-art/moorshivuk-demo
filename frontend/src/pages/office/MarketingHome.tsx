import { FileText } from 'lucide-react'
import { useMe } from '../../auth/auth'
import { NavTile, PageHeader } from '../../components/layout'

export default function MarketingHome() {
  const { data: me } = useMe()
  return (
    <>
      <PageHeader title={`שלום, ${me?.full_name ?? ''}`} subtitle="שיווק וחוזים" />
      <div className="grid gap-4 md:grid-cols-2">
        <NavTile to="/marketing/contracts" icon={<FileText className="size-6" />} title="חידוש חוזים" description="ניהול חוזי הלקוחות" />
      </div>
    </>
  )
}
