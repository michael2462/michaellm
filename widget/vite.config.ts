import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Vite config for the portfolio widget.
 *
 * Output: dist/widget.js  — a single IIFE bundle you can drop into Figma Sites
 * as a code component entry point, or serve from any CDN.
 *
 * The entry is src/ChatWidget.tsx which exports the default React component.
 * AnchorMarker.tsx and SectionScrollRouter.tsx are separate Figma code components
 * and can be built by changing the entry point or copying them directly.
 */
export default defineConfig({
  plugins: [react()],
  build: {
    lib: {
      entry: 'src/ChatWidget.tsx',
      name: 'PortfolioWidget',
      fileName: 'widget',
      formats: ['es', 'umd'],
    },
    rollupOptions: {
      // Figma Sites bundles React itself; mark as external to avoid double-loading
      external: ['react', 'react-dom', 'react/jsx-runtime'],
      output: {
        globals: {
          react: 'React',
          'react-dom': 'ReactDOM',
          'react/jsx-runtime': 'ReactJSXRuntime',
        },
      },
    },
    minify: true,
    sourcemap: false,
  },
});
