import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Embed build config — PRIMARY deployment path for the portfolio chatbot.
 *
 * Produces dist/chatwidget.embed.iife.js — a single self-contained IIFE with
 * React bundled. No external dependencies; mounts itself on DOMContentLoaded.
 *
 * Deployment:
 *   1. npm run build:embed  →  dist/chatwidget.embed.iife.js
 *   2. Upload to Cloudflare Pages (or any CDN)
 *   3. In Figma Sites → Website Settings → Custom Code → End of body:
 *        <script src="https://your-pages-domain.pages.dev/chatwidget.embed.iife.js"></script>
 *   4. Remove per-page ChatWidget Code Component instances from Figma canvas
 *
 * Per-page paste (ChatWidget.tsx into a Figma Code Component) is the fallback
 * only if CDN hosting is not available.
 */
export default defineConfig({
  plugins: [react()],
  // Replace process.env.NODE_ENV at build time so the browser IIFE contains no
  // Node-style `process` references. Vite does this automatically in app mode
  // but NOT in library/IIFE mode — without this, React's source ships
  // raw `process.env.NODE_ENV` into the bundle and throws at runtime.
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  build: {
    lib: {
      entry: 'src/embed.tsx',
      name: 'PortfolioWidgetEmbed',
      fileName: 'chatwidget.embed',
      formats: ['iife'],
    },
    // React IS bundled — no external dependency assumption
    rollupOptions: {},
    minify: true,
    sourcemap: false,
    outDir: 'dist',
    emptyOutDir: false, // preserve the existing widget.mjs / widget.umd.js outputs
  },
});
