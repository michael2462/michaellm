/**
 * Widget configuration — single source of truth for endpoint and runtime settings.
 *
 * Change WORKER_URL here if you redeploy the backend to a different endpoint.
 *
 * ⚠ Figma Sites constraint: ChatWidget.tsx must be self-contained (no relative imports
 * at runtime). For the Figma paste workflow, keep the URL in ChatWidget.tsx in sync
 * with this file manually. Alternatively, run `npm run build` in /widget to produce
 * a bundled ChatWidget that has this import resolved.
 */
export const WORKER_URL = 'https://your-worker.workers.dev/api/chat';
