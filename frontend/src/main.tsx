import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { FeedbackProvider } from './components/feedback'
import { ApiError } from './lib/api'
import { keepFieldCache } from './lib/offline/cache'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      // Retry network hiccups (field connections), never auth/validation errors
      retry: (failureCount, error) =>
        failureCount < 2 && (!(error instanceof ApiError) || error.status === 0 || error.status >= 500),
    },
    // Run actions even without a connection, so they fail at once with "no connection" instead of
    // waiting silently (a visit report handles that itself: it is kept on the phone)
    mutations: { networkMode: 'always' },
  },
})

// The technician's field data stays on the phone for work without a connection
keepFieldCache(queryClient)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <App />
      </FeedbackProvider>
    </QueryClientProvider>
  </StrictMode>,
)
