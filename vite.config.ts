import { defineConfig } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { libraryPlugin } from './scripts/library-plugin'

// Cross-origin isolation включает SharedArrayBuffer → многопоточный WASM у onnxruntime.
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig({
  plugins: [libraryPlugin(), react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  // Библиотеки — тысячи файлов: не следим за ними, запись каталога не перезагружает страницу.
  server: { host: 'localhost', headers: isolationHeaders, watch: { ignored: ['**/public/library/**'] } },
  preview: { host: 'localhost', headers: isolationHeaders },
  build: { target: 'esnext' },
})
