import { defineConfig } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { fontsPlugin } from './scripts/fonts-plugin'
import { libraryPlugin } from './scripts/library-plugin'
import { modelsPlugin } from './scripts/models-plugin'
import { terminalPlugin } from './scripts/terminal-plugin'

// Cross-origin isolation включает SharedArrayBuffer → многопоточный WASM у onnxruntime.
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig({
  plugins: [libraryPlugin(), fontsPlugin(), modelsPlugin(), terminalPlugin(), react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
  worker: { format: 'es' },
  // Загрузчики FBX/OBJ/STL берутся лениво при первом импорте: без include Vite находит их только тогда и перезагружает страницу посреди импорта
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
    include: ['three/examples/jsm/loaders/FBXLoader.js', 'three/examples/jsm/loaders/OBJLoader.js', 'three/examples/jsm/loaders/MTLLoader.js', 'three/examples/jsm/loaders/STLLoader.js', 'three/examples/jsm/loaders/TGALoader.js', 'three/examples/jsm/exporters/GLTFExporter.js', 'three/examples/jsm/utils/SkeletonUtils.js'],
  },
  // Библиотеки — тысячи файлов, модели — сотни мегабайт: не следим, их запись не перезагружает страницу.
  server: { host: 'localhost', headers: isolationHeaders, watch: { ignored: ['**/public/library/**', '**/public/models/**'] } },
  preview: { host: 'localhost', headers: isolationHeaders },
  build: { target: 'esnext' },
})
