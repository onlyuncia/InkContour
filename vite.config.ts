import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

const repositoryName = process.env.GITHUB_REPOSITORY?.split('/')[1]
const pagesBase = repositoryName?.endsWith('.github.io') ? '/' : `/${repositoryName ?? 'tattoo-editor-demo'}/`

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**'],
    },
    port: 5174,
  },
  base: pagesBase,
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  // poly2tri's UMD wrapper checks for a Node-style `global` - doesn't exist in the browser.
  define: {
    global: 'globalThis',
  },
})

