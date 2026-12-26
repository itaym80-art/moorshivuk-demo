import { lazy, type ReactNode, Suspense } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import { homeFor, RequireRole, useMe, useSessionExpiry } from './auth/auth'
import { AppShell } from './components/layout'
import { Spinner } from './components/ui'
import type { Role } from './lib/types'
import LoginPage from './pages/LoginPage'

// Each workspace is its own chunk, so a technician's phone only downloads the field screens
const OpsHome = lazy(() => import('./pages/ops/OpsHome'))
const SitesPage = lazy(() => import('./pages/ops/SitesPage'))
const DevicesPage = lazy(() => import('./pages/ops/DevicesPage'))
const RoundsPage = lazy(() => import('./pages/ops/RoundsPage'))
const NewRoundPage = lazy(() => import('./pages/ops/NewRoundPage'))
const WeeklyPlanPage = lazy(() => import('./pages/ops/WeeklyPlanPage'))
const UntreatedReportPage = lazy(() => import('./pages/ops/UntreatedReportPage'))
const FaultsReportPage = lazy(() => import('./pages/ops/FaultsReportPage'))
const VisitHistoryPage = lazy(() => import('./pages/shared/VisitHistoryPage'))
const MaterialsPage = lazy(() => import('./pages/shared/MaterialsPage'))
const ContractsPage = lazy(() => import('./pages/shared/ContractsPage'))
const TechHome = lazy(() => import('./pages/field/TechHome'))
const WorkOrderPage = lazy(() => import('./pages/field/WorkOrderPage'))
const VisitReportPage = lazy(() => import('./pages/field/VisitReportPage'))
const FaultReportPage = lazy(() => import('./pages/field/FaultReportPage'))
const ProducerHome = lazy(() => import('./pages/office/ProducerHome'))
const MarketingHome = lazy(() => import('./pages/office/MarketingHome'))

function HomeRedirect() {
  const { data: me, isPending } = useMe()
  if (isPending) return <Spinner />
  return <Navigate to={me ? homeFor[me.role] : '/login'} replace />
}

function NotFound() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-bold">הדף לא נמצא</h1>
      <a href="/" className="mt-4 inline-block font-semibold text-accent hover:underline">
        חזרה למסך הבית
      </a>
    </div>
  )
}

function guard(roles: Role[], element: ReactNode) {
  return (
    <RequireRole roles={roles}>
      <Suspense fallback={<Spinner />}>{element}</Suspense>
    </RequireRole>
  )
}

// Each section is guarded by role (the API enforces the same rules server-side)
const routes = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/', element: <HomeRedirect /> },
  {
    element: (
      <RequireRole roles={['operations_manager', 'field_technician', 'producer', 'marketing_manager']}>
        <AppShell />
      </RequireRole>
    ),
    children: [
      {
        path: '/ops',
        children: [
          { index: true, element: guard(['operations_manager'], <OpsHome />) },
          { path: 'sites', element: guard(['operations_manager'], <SitesPage />) },
          { path: 'devices', element: guard(['operations_manager'], <DevicesPage />) },
          { path: 'rounds', element: guard(['operations_manager'], <RoundsPage />) },
          { path: 'rounds/new', element: guard(['operations_manager'], <NewRoundPage />) },
          { path: 'weekly', element: guard(['operations_manager'], <WeeklyPlanPage />) },
          { path: 'untreated', element: guard(['operations_manager'], <UntreatedReportPage />) },
          { path: 'faults', element: guard(['operations_manager'], <FaultsReportPage />) },
          { path: 'rounds/:id/edit', element: guard(['operations_manager'], <NewRoundPage />) },
          { path: 'visit', element: guard(['operations_manager'], <VisitReportPage />) },
          { path: 'visits', element: guard(['operations_manager'], <VisitHistoryPage />) },
        ],
      },
      {
        path: '/field',
        children: [
          { index: true, element: guard(['field_technician'], <TechHome />) },
          { path: 'work-order', element: guard(['field_technician'], <WorkOrderPage />) },
          { path: 'visit', element: guard(['field_technician'], <VisitReportPage />) },
          { path: 'visit/:visitId', element: guard(['field_technician'], <VisitReportPage />) },
          { path: 'fault', element: guard(['field_technician'], <FaultReportPage />) },
          { path: 'visits', element: guard(['field_technician'], <VisitHistoryPage />) },
        ],
      },
      {
        path: '/inventory',
        children: [
          { index: true, element: guard(['producer'], <ProducerHome />) },
          { path: 'materials', element: guard(['producer'], <MaterialsPage />) },
        ],
      },
      {
        path: '/marketing',
        children: [
          { index: true, element: guard(['marketing_manager'], <MarketingHome />) },
          { path: 'contracts', element: guard(['marketing_manager'], <ContractsPage />) },
        ],
      },
      { path: '*', element: <NotFound /> },
    ],
  },
])

export default function App() {
  useSessionExpiry()
  return <RouterProvider router={routes} />
}
