import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

const output = resolve(process.env.PEEK_DEV_OUT || 'out')
const port = Number(process.env.PEEK_PORT)
if (process.env.NODE_ENV_ELECTRON_VITE === 'development' && (!Number.isInteger(port) || port < 1024 || port > 65535)) throw new Error('开发启动必须由 Portkeeper 提供 PEEK_PORT，请使用 npm run dev')

export default defineConfig({
  main: { build: { outDir: resolve(output, 'main'), rollupOptions: { input: resolve('src/main/index.ts') } } },
  preload: { build: { outDir: resolve(output, 'preload'), rollupOptions: { input: resolve('src/preload/index.ts'), output: { format: 'cjs', entryFileNames: 'index.cjs' } } } },
  renderer: {
    root: 'src/renderer',
    plugins: [react()],
    server: { host: '127.0.0.1', port: Number.isInteger(port) ? port : undefined, strictPort: true },
    build: { outDir: resolve(output, 'renderer'), rollupOptions: { input: resolve('src/renderer/index.html') } }
  }
})
