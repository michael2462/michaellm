/**
 * embed.tsx — Auto-mount entry point for the site-wide IIFE build.
 *
 * ── Primary deployment path ──────────────────────────────────────────────────
 * Build:  npm run build:embed  →  dist/chatwidget.embed.iife.js
 * Host:   upload dist/chatwidget.embed.iife.js to Cloudflare Pages (or any CDN)
 * Inject: Figma Sites → Website Settings → Custom Code → End of body:
 *           <script src="https://portfolio-widget-cdn.pages.dev/chatwidget.embed.iife.js"></script>
 *
 * The script is self-contained (React bundled). It creates a mount div in
 * document.body and renders ChatWidget once. A guard prevents double-mounting.
 *
 * After adding the site-wide script, remove any ChatWidget Code Component
 * instances from individual Figma pages — otherwise the widget mounts twice.
 * AnchorMarker and SectionScrollRouter instances should remain per-page.
 *
 * ── Fallback path (only if CDN hosting is not available) ─────────────────────
 * Paste the contents of ChatWidget.tsx directly into a Figma Code Component
 * and place it on each page manually. sessionStorage provides state continuity
 * across full-page navigations — the UX is identical from the user's perspective.
 *
 * ── Bootstrap strategy ───────────────────────────────────────────────────────
 * Figma Sites builds the page with its own JS framework, so readyState and
 * DOMContentLoaded timing are not fully reliable as single triggers.
 * Four independent mount attempts cover all known timing windows:
 *   1. Immediate — handles scripts running after body is ready
 *   2. DOMContentLoaded — handles scripts running before parser finishes
 *   3. setTimeout(0) — handles async framework hydration completing after sync init
 *   4. setTimeout(500) — belt-and-suspenders for deferred Figma Sites injection
 * The getElementById guard inside mount() is the sole de-duplication mechanism.
 * If document.body is null on any attempt, that attempt reschedules itself.
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import ChatWidget from './ChatWidget';

// ── Debug markers — visible immediately in DevTools console / window ──────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(window as any).__MSCB_EMBED_LOADED__ = true;
console.log('[mscb] embed.iife.js executing — readyState:', document.readyState, '| body:', !!document.body);

const ROOT_ID = 'mscb-root';

function mount() {
  // De-duplication: if the root already exists, nothing to do.
  if (document.getElementById(ROOT_ID)) {
    console.log('[mscb] mount() skipped — root already exists');
    return;
  }

  // Body guard: Figma Sites may run scripts before document.body is available.
  // Retry in 50ms rather than failing silently.
  if (!document.body) {
    console.warn('[mscb] mount() — document.body not ready, retrying in 50ms');
    setTimeout(mount, 50);
    return;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).__MSCB_MOUNT_ATTEMPTED__ = true;
  console.log('[mscb] mount() — appending root div to body');

  try {
    const div = document.createElement('div');
    div.id = ROOT_ID;
    document.body.appendChild(div);
    console.log('[mscb] root div appended — starting React render');

    try {
      ReactDOM.createRoot(div).render(React.createElement(ChatWidget));
      console.log('[mscb] React render initiated successfully');
    } catch (e) {
      console.error('[mscb] React render failed:', e);
    }
  } catch (e) {
    console.error('[mscb] failed to append root div:', e);
  }
}

// ── Strategy 1: immediate (readyState is 'interactive' or 'complete') ─────────
mount();

// ── Strategy 2: DOMContentLoaded (readyState was 'loading' at script eval) ───
document.addEventListener('DOMContentLoaded', mount);

// ── Strategy 3: next-tick — handles frameworks that mutate body after sync init
setTimeout(mount, 0);

// ── Strategy 4: deferred fallback — covers Figma Sites' own hydration delay ──
setTimeout(mount, 500);
