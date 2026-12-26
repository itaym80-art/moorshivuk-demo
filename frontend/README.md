# Frontend — React + Vite + TypeScript + Tailwind

Hebrew, RTL, mobile-first PWA. Talks to the FastAPI backend under `/api` (same origin;
in development Vite proxies `/api` to `http://127.0.0.1:8000`).

```bash
npm install
npm run dev        # http://localhost:5173 (backend must run on :8000)
npm run typecheck
npm run lint
npm test
npm run build      # -> dist/, served by the backend in production
```

Layout: `src/lib` (API client, types, Hebrew labels, formatting), `src/components`
(UI primitives, layout, dialogs, photos, responsive table), `src/pages/<workspace>`
(`ops`, `field`, `office`, `shared`). Each workspace is lazy-loaded.
