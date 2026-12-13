/// Пустой холст (образец пользователя 2026-12-14): три наклонённых блока-окна без полосы заголовка, дугой над ними цветные
/// значки файлов, видео, фото, музыки (Myna UI Icons, MIT), 3D-модели (IconOven, MIT) и SVG (Material Design Icons, Apache 2.0),
/// под ними подпись. Вся кнопка — выбор файлов, перетаскивание — на сам холст.
/// Цвет надписей и блоков считается от фона проекта: чёрные или белые чернила, блоки — смесь чернил с фоном, непрозрачные,
/// чтобы передний закрывал задние.
import type { CSSProperties, ReactNode } from 'react'
import { cx } from './ui/controls'

const Glyph = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="100%" height="100%" fill="currentColor" aria-hidden>{children}</svg>
)

const VideoGlyph = () => <Glyph><path d="M11.943 2.25h.114c2.073 0 3.705 0 4.98.171c1.31.176 2.354.545 3.175 1.367c.822.821 1.19 1.866 1.367 3.174l.033.271a.75.75 0 0 1 .033.334c.105 1.175.105 2.617.105 4.376v.114c0 1.744 0 3.177-.102 4.347a.8.8 0 0 1-.027.28q-.02.18-.042.354c-.176 1.308-.545 2.353-1.367 3.174c-.821.822-1.866 1.19-3.174 1.367c-1.276.171-2.908.171-4.981.171h-.114c-2.073 0-3.705 0-4.98-.171c-1.31-.176-2.354-.545-3.175-1.367c-.822-.821-1.19-1.866-1.367-3.174c-.171-1.276-.171-2.908-.171-4.981v-.114c0-2.073 0-3.705.171-4.98c.176-1.31.545-2.354 1.367-3.175c.821-.822 1.866-1.19 3.174-1.367c1.276-.171 2.908-.171 4.981-.171m8.25 13.473c.047-.823.055-1.797.057-2.973h-3.1v2.973zm-3.042 1.5v2.821c.956-.163 1.551-.443 2-.892c.439-.438.716-1.015.88-1.929zm-10.5 2.785v-2.785H3.968c.165.914.442 1.49.88 1.929c.418.417.961.689 1.803.856m-2.844-4.285h2.844V12.75h-2.9c0 1.176.01 2.15.056 2.973M3.75 11.25h2.9V8.223H3.81c-.05.834-.058 1.825-.06 3.027m.228-4.527h2.673v-2.73c-.842.166-1.385.438-1.803.855c-.429.43-.704.992-.87 1.875m13.173-2.767v2.767h2.87c-.165-.883-.44-1.445-.87-1.875c-.449-.449-1.044-.73-2-.892m3.039 4.267h-3.04v3.027h3.1c-.002-1.202-.01-2.193-.06-3.027" /></Glyph>

const ImageGlyph = () => <Glyph><path d="M7.25 8a1.25 1.25 0 1 1 2.5 0a1.25 1.25 0 0 1-2.5 0" /><path d="M9.367 2.25h5.266c1.092 0 1.958 0 2.655.057c.714.058 1.317.18 1.869.46a4.75 4.75 0 0 1 2.075 2.077c.281.55.403 1.154.461 1.868c.057.697.057 1.563.057 2.655v5.266c0 1.092 0 1.958-.057 2.655c-.058.714-.18 1.317-.46 1.869a4.75 4.75 0 0 1-2.076 2.075c-.552.281-1.155.403-1.869.461c-.697.057-1.563.057-2.655.057H9.367c-1.092 0-1.958 0-2.655-.057c-.714-.058-1.317-.18-1.868-.46a4.75 4.75 0 0 1-2.076-2.076c-.281-.552-.403-1.155-.46-1.869c-.058-.697-.058-1.563-.058-2.655V9.367c0-1.092 0-1.958.057-2.655c.058-.714.18-1.317.46-1.868a4.75 4.75 0 0 1 2.077-2.076c.55-.281 1.154-.403 1.868-.461c.697-.057 1.563-.057 2.655-.057M3.75 13.753v.847c0 1.133 0 1.937.052 2.566c.05.62.147 1.005.302 1.31a3.25 3.25 0 0 0 1.42 1.42c.305.155.69.251 1.31.302c.389.032.845.044 1.404.049c-.046-1.392.167-2.71.593-3.92c-1.12-1.606-2.98-2.641-5.08-2.574m16.5-3.084c-5.863-.493-10.727 3.874-10.511 9.581h4.86c1.133 0 1.937 0 2.566-.052c.62-.05 1.005-.147 1.31-.302a3.25 3.25 0 0 0 1.42-1.42c.155-.305.251-.69.302-1.31c.052-.63.052-1.434.052-2.566zM5.75 8a2.75 2.75 0 1 0 5.5 0a2.75 2.75 0 0 0-5.5 0m1.5 0a1.25 1.25 0 1 1 2.5 0a1.25 1.25 0 0 1-2.5 0" /></Glyph>

const MusicGlyph = () => <Glyph><path d="M19.978 4.251c.141-.013.272.1.272.255v9.07a3.5 3.5 0 0 0-2.062-.665c-1.977 0-3.563 1.621-3.563 3.6s1.586 3.6 3.563 3.6c1.976 0 3.562-1.622 3.562-3.6V4.506c0-1.029-.88-1.843-1.91-1.749l-10.375.956a1.753 1.753 0 0 0-1.59 1.748v9.254a3.5 3.5 0 0 0-2.062-.664c-1.977 0-3.563 1.621-3.563 3.6c0 1.978 1.586 3.599 3.563 3.599c1.976 0 3.562-1.62 3.562-3.6V5.462c0-.135.102-.243.228-.254z" /></Glyph>

const FileGlyph = () => <Glyph><path d="M4.5 5.25a3 3 0 0 1 3-3h2.228c1.093 0 2.245.393 3.327.987c1.09.598 2.159 1.428 3.098 2.368s1.767 2.006 2.364 3.092c.591 1.077.983 2.221.983 3.303v6.75a3 3 0 0 1-3 3h-9a3 3 0 0 1-3-3zm12.481 3.788a13 13 0 0 0-1.889-2.373a13 13 0 0 0-2.38-1.894q.038.234.038.479V7.5a1.5 1.5 0 0 0 1.5 1.5h2.25q.246 0 .481.038" /></Glyph>

const ModelGlyph = () => <Glyph><g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}><path d="m13.32 3.47l5.61 3.06q1.32.72 1.32 2.22v6.5q0 1.5-1.32 2.22l-5.61 3.06q-1.32.72-2.64 0l-5.61-3.06q-1.32-.72-1.32-2.22v-6.5q0-1.5 1.32-2.22l5.61-3.06q1.32-.72 2.64 0" /><path d="m4.5 7.75l7.5 4l7.5-4m-7.5 4v8.5" /></g></Glyph>

const SvgGlyph = () => <Glyph><path d="M5.13 10.71h3.74L6.22 8.06c-1.01 0-1.83-.82-1.83-1.84a1.83 1.83 0 0 1 1.83-1.83c1.02 0 1.84.82 1.84 1.83l2.65 2.65V5.13a1.84 1.84 0 0 1 0-2.59a1.81 1.81 0 0 1 2.58 0c.71.71.71 1.87 0 2.59v3.74l2.66-2.65a1.83 1.83 0 0 1 3.66 0c0 1.02-.82 1.84-1.83 1.84l-2.65 2.65h3.74a1.84 1.84 0 0 1 2.59 0c.72.71.72 1.87 0 2.58c-.71.71-1.87.71-2.59 0h-3.74l2.65 2.66c1.01 0 1.83.81 1.83 1.83a1.83 1.83 0 0 1-1.83 1.83c-1.02 0-1.83-.82-1.83-1.83l-2.66-2.65v3.74c.71.72.71 1.88 0 2.59c-.71.72-1.87.72-2.58 0a1.84 1.84 0 0 1 0-2.59v-3.74l-2.65 2.65c0 1.01-.82 1.83-1.84 1.83a1.83 1.83 0 0 1 0-3.66l2.65-2.66H5.13c-.72.71-1.88.71-2.59 0a1.81 1.81 0 0 1 0-2.58a1.84 1.84 0 0 1 2.59 0" /></Glyph>

// Поле 352 × 251. Блоки — посередине, при наведении веер чуть раскрывается
const ART = { w: 352, h: 251 }
const CARDS = [
  { left: 68, top: 146, w: 118, h: 90, rot: -9, hover: 'group-hover:-translate-x-1.5 group-hover:-rotate-[11deg]' },
  { left: 118, top: 116, w: 126, h: 94, rot: 3, hover: 'group-hover:-translate-y-1 group-hover:rotate-[4deg]' },
  { left: 158, top: 154, w: 124, h: 92, rot: -3, hover: 'group-hover:translate-x-1.5 group-hover:-rotate-[2deg]' },
]
// Значки — дугой над блоками по окружности с центром в середине блоков (просьба 2026-12-14: «по кругу чуть выше,
// расстояние между ними одинаковое», затем «арку чуть побольше» и «ещё больше»): от 160° до 20° через 28°, радиус 170, соседние на равном расстоянии.
// Цвета — видов слоёв вперемешку, чтобы соседние не сливались, но ярче и сочнее самих слоёв («чуть ярче»). При наведении каждый отъезжает от центра на 4 px
const RING = { cx: 175, cy: 181, r: 170, size: 28 }
const ICONS = [
  { name: 'files', glyph: <FileGlyph />, color: 'shape', rot: -14 },
  { name: 'video', glyph: <VideoGlyph />, color: 'video', rot: -10 },
  { name: 'image', glyph: <ImageGlyph />, color: 'text', rot: 8 },
  { name: 'music', glyph: <MusicGlyph />, color: 'audio', rot: -6 },
  { name: 'model', glyph: <ModelGlyph />, color: 'image', rot: 10 },
  { name: 'svg', glyph: <SvgGlyph />, color: 'line', rot: 14 },
].map((it, i) => {
  const a = ((160 - i * 28) * Math.PI) / 180
  return { ...it, x: RING.cx + RING.r * Math.cos(a) - RING.size / 2, y: RING.cy - RING.r * Math.sin(a) - RING.size / 2, hx: 4 * Math.cos(a), hy: -4 * Math.sin(a) }
})

export function EmptyStage({ width, height, canvas, background, luminance, onPick }: {
  width: number
  height: number
  canvas: { width: number; height: number }
  background: string
  luminance: number
  onPick: () => void
}) {
  const ink = luminance > 0.179 ? 'black' : 'white'
  const paper = background === 'transparent' ? '#2b2b33' : background
  // Вторая строка тише первой, но контраст с фоном не ниже 4,5:1: на почти чёрном — 0,55, на крайних — 0,8
  const quiet = luminance < 0.02 ? 'opacity-55' : (luminance < 0.09 || luminance > 0.32) && 'opacity-80'
  const scale = Math.min(1.1, (width - 40) / ART.w, (height - 150) / ART.h)
  const art = scale >= 0.55
  return (
    <button
      type="button"
      onClick={onPick}
      data-empty-stage=""
      aria-label="Выбрать файлы"
      title="Каждый файл станет отдельным слоем"
      className="group absolute inset-0 flex cursor-pointer flex-col items-center justify-center overflow-hidden text-center"
      style={{ color: ink }}
    >
      {art && (
        <span aria-hidden className="relative mb-6 block shrink-0" style={{ width: ART.w * scale, height: ART.h * scale }}>
          <span className="absolute top-0 left-0 block origin-top-left" style={{ width: ART.w, height: ART.h, transform: `scale(${scale})` }}>
            {CARDS.map((c, i) => (
              <span
                key={i}
                data-empty-card=""
                className={cx('absolute block rounded-[10px] border transition-transform duration-300 ease-out', c.hover)}
                style={{
                  left: c.left, top: c.top, width: c.w, height: c.h, rotate: `${c.rot}deg`,
                  background: `color-mix(in srgb, ${ink} ${ink === 'white' ? 9 : 4}%, ${paper})`,
                  borderColor: `color-mix(in srgb, ${ink} ${ink === 'white' ? 15 : 11}%, ${paper})`,
                  boxShadow: ink === 'white' ? '0 12px 28px -12px rgb(0 0 0 / 0.7)' : '0 10px 24px -14px rgb(0 0 0 / 0.25)',
                } as CSSProperties}
              />
            ))}
            {ICONS.map((it) => (
              <span
                key={it.name}
                data-empty-icon={it.name}
                className="absolute block transition-[translate] duration-300 ease-out group-hover:[translate:var(--hx)_var(--hy)]"
                style={{ left: it.x, top: it.y, width: RING.size, height: RING.size, rotate: `${it.rot}deg`, color: `oklch(from var(--color-kind-${it.color}) ${ink === 'white' ? 'calc(l + 0.1)' : 'l'} calc(c * 1.35) h)`, '--hx': `${it.hx}px`, '--hy': `${it.hy}px` } as CSSProperties}
              >
                {it.glyph}
              </span>
            ))}
          </span>
        </span>
      )}
      {width >= 180 && height >= 90 && (
        <>
          <span className="text-[14px] font-medium">Добавь видео, фото или музыку</span>
          <span data-empty-hint="" className={cx('mt-1.5 text-[12px]', quiet)}>
            Перетащи сюда или <span className="underline decoration-current/50 underline-offset-[3px] group-hover:decoration-current">выбери файлы</span>
          </span>
        </>
      )}
      {width >= 140 && height >= 140 && (
        <span className={cx('mt-4 text-[11px] tabular-nums', quiet)}>Холст {canvas.width} × {canvas.height}</span>
      )}
    </button>
  )
}
