import { Program, Target, createImageTexture, formats, type GL, type TexFormat } from './core'
import * as S from './shaders'
import type { MaskPixels, MatteSettings, ViewMode } from '../lib/types'

type ProgramName =
  | 'prep' | 'gfH' | 'gfV' | 'box1' | 'box2' | 'gauss' | 'refine' | 'morph' | 'fgDown' | 'fgEst' | 'fgFinal' | 'bgDown' | 'comp'

/** Шейдеры компилируются один раз на GL-контекст и общие для всех рендереров этого контекста. */
const programCache = new WeakMap<GL, Record<ProgramName, Program>>()

function programsFor(gl: GL) {
  let p = programCache.get(gl)
  if (!p) {
    const mk = (fs: string, label: string) => new Program(gl, fs, label)
    p = {
      prep: mk(S.PREP_FS, 'prep'),
      gfH: mk(S.GF_H_FS, 'gfH'),
      gfV: mk(S.GF_V_FS, 'gfV'),
      box1: mk(S.BOX1_FS, 'box1'),
      box2: mk(S.BOX2_FS, 'box2'),
      gauss: mk(S.GAUSS_FS, 'gauss'),
      refine: mk(S.REFINE_FS, 'refine'),
      morph: mk(S.MORPH_FS, 'morph'),
      fgDown: mk(S.FG_DOWN_FS, 'fgDown'),
      fgEst: mk(S.FG_EST_FS, 'fgEst'),
      fgFinal: mk(S.FG_FINAL_FS, 'fgFinal'),
      bgDown: mk(S.BG_DOWN_FS, 'bgDown'),
      comp: mk(S.COMPOSITE_FS, 'composite'),
    }
    programCache.set(gl, p)
  }
  return p
}

export function createGL(canvas: HTMLCanvasElement | OffscreenCanvas, alpha = true): GL {
  const gl = canvas.getContext('webgl2', {
    alpha,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
  }) as GL | null
  if (!gl) throw new Error('WebGL2 недоступен в этом браузере')
  if (!gl.getExtension('EXT_color_buffer_float')) {
    throw new Error('GPU не поддерживает float render targets (EXT_color_buffer_float)')
  }
  return gl
}

export interface RenderInput {
  /** Новый кадр для загрузки; null — использовать уже загруженный (если sourceKey не поменялся). */
  source: TexImageSource | null
  sourceKey: string | number
  sourceWidth: number
  sourceHeight: number
  /**
   * Индекс маски для текущего кадра; -1 — на этом кадре ничего не вырезается:
   * кадр идёт как есть (фон без эффектов), слои «за объектом» видны целиком.
   */
  maskIndex: number
  /** Поколение набора масок: меняется при новом анализе → сбрасывает кэш текстур. */
  maskGeneration: number
  getMask: (index: number) => MaskPixels | null
  matte: MatteSettings
  view: ViewMode
  /** Показывать прозрачность шахматкой (превью). */
  checker: boolean
  width: number
  height: number
}

const VIEW_CODE: Record<ViewMode, number> = { matte: 1, cutout: 2, overlay: 3, original: 4 }

const MASK_CACHE = 16

interface MaskTexture {
  tex: WebGLTexture
  w: number
  h: number
}
const RANGE_SIGMA = 0.22

/**
 * Пайплайн маски одного видео: временной фильтр → guided filter → уровни → морфология → растушёвка →
 * очистка цвета краёв. На выходе — вырезанный объект (premultiplied RGBA) или служебные виды.
 * Пишет в холст или в текстуру (для композитора слоёв).
 */
export class Renderer {
  readonly gl: GL
  private fmt: ReturnType<typeof formats>
  private p: Record<ProgramName, Program>
  private targets = new Map<string, Target>()
  private vao: WebGLVertexArrayObject
  private srcTex: WebGLTexture
  private blackTex: WebGLTexture
  private maskTex = new Map<number, MaskTexture>()
  private maskGen = -1
  private keys: Record<'src' | 'matte' | 'fg', string | number | undefined> = {
    src: undefined,
    matte: undefined,
    fg: undefined,
  }
  private lost = false

  constructor(
    readonly canvas: HTMLCanvasElement | OffscreenCanvas,
    opts: { alpha?: boolean; gl?: GL } = {},
  ) {
    const gl = opts.gl ?? createGL(canvas, opts.alpha ?? true)
    const floatLinear = !!gl.getExtension('OES_texture_float_linear')
    this.gl = gl
    this.fmt = formats(gl, floatLinear)
    this.vao = gl.createVertexArray()!
    this.p = programsFor(gl)
    this.srcTex = createImageTexture(gl)
    this.blackTex = createImageTexture(gl)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]))

    if ('addEventListener' in canvas) {
      canvas.addEventListener('webglcontextlost', () => (this.lost = true))
    }
  }

  get isLost() {
    return this.lost || this.gl.isContextLost()
  }

  /** Сбросить кэши результатов (например, при смене видео). */
  invalidate() {
    for (const k of Object.keys(this.keys) as (keyof typeof this.keys)[]) this.keys[k] = undefined
  }

  private rt(name: string, w: number, h: number, fmts: TexFormat[]) {
    let t = this.targets.get(name)
    if (!t || t.w !== w || t.h !== h) {
      t?.dispose()
      t = new Target(this.gl, w, h, fmts)
      this.targets.set(name, t)
    }
    return t
  }

  private draw(target: Pick<Target, 'fb' | 'w' | 'h'> | null, w?: number, h?: number) {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null)
    gl.viewport(0, 0, target ? target.w : w!, target ? target.h : h!)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  private upload(tex: WebGLTexture, image: TexImageSource, premultiply: boolean) {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply)
    // ImageBitmap игнорирует UNPACK_PREMULTIPLY_ALPHA_WEBGL: через холст браузер отдаёт прямой цвет.
    if (image instanceof ImageBitmap && !premultiply) {
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!
      ctx.drawImage(image, 0, 0)
      image = ctx.canvas
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  }

  private maskTexture(index: number, getMask: RenderInput['getMask']): MaskTexture | null {
    const gl = this.gl
    const cached = this.maskTex.get(index)
    if (cached) {
      // LRU: переносим в конец
      this.maskTex.delete(index)
      this.maskTex.set(index, cached)
      return cached
    }
    const m = getMask(index)
    if (!m) return null
    const tex = createImageTexture(gl)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, m.width, m.height, 0, gl.RED, gl.UNSIGNED_BYTE, m.data)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    const entry = { tex, w: m.width, h: m.height }
    this.maskTex.set(index, entry)
    while (this.maskTex.size > MASK_CACHE) {
      const [oldIdx, old] = this.maskTex.entries().next().value!
      gl.deleteTexture(old.tex)
      this.maskTex.delete(oldIdx)
    }
    return entry
  }

  /** out — отрисовать в текстуру (в «пространстве изображения»), иначе — в холст. */
  render(inp: RenderInput, out?: Target) {
    if (this.isLost) return
    const gl = this.gl
    const { fmt, p } = this
    const W = Math.max(1, Math.round(inp.width))
    const H = Math.max(1, Math.round(inp.height))
    if (!out) {
      if (this.canvas.width !== W) this.canvas.width = W
      if (this.canvas.height !== H) this.canvas.height = H
    }
    gl.bindVertexArray(this.vao)
    gl.disable(gl.BLEND)

    if (inp.maskGeneration !== this.maskGen) {
      for (const t of this.maskTex.values()) gl.deleteTexture(t.tex)
      this.maskTex.clear()
      this.maskGen = inp.maskGeneration
      this.keys.matte = this.keys.fg = undefined
    }

    // --- входные изображения ---
    if (inp.source && inp.sourceKey !== this.keys.src) {
      this.upload(this.srcTex, inp.source, false)
      this.keys.src = inp.sourceKey
    }
    const src = this.srcTex

    const scale = W / inp.sourceWidth
    const m = inp.matte
    const wantsMatte = inp.view !== 'original' && inp.maskIndex >= 0
    let alphaTex = this.blackTex
    let fgTex: WebGLTexture | null = null
    let matteKey = 'none'

    const center = wantsMatte ? this.maskTexture(inp.maskIndex, inp.getMask) : null
    if (center) {
      const nb = [-2, -1, 1, 2].map((d) => {
        const idx = inp.maskIndex + d
        return idx >= 0 && m.temporal > 0.01 ? this.maskTexture(idx, inp.getMask) : null
      })
      // Соседи могли оказаться другого размера (не бывает в рамках одного анализа, но на всякий случай)
      const neighbors = nb.map((t) => (t && t.w === center.w && t.h === center.h ? t : null))
      const avail = neighbors.map((t) => (t ? 1 : 0)).join('')
      matteKey = JSON.stringify([
        inp.sourceKey, inp.maskIndex, avail, W, H,
        m.temporal, m.refine, m.refineRadius, m.refineDetail, m.refineAmount, m.black, m.white, m.choke, m.feather,
      ])

      const alphaA = this.rt('alphaA', W, H, [fmt.r16f])
      if (matteKey !== this.keys.matte) {
        const Mw = center.w
        const Mh = center.h
        // 1. Временное сглаживание + гайд в разрешении маски
        const sigmaT = m.temporal * 1.6
        const tw = (k: number, t: unknown) => (t && sigmaT > 0.05 ? Math.exp(-(k * k) / (2 * sigmaT * sigmaT)) : 0)
        const weights = [tw(2, neighbors[0]), tw(1, neighbors[1]), 1, tw(1, neighbors[2]), tw(2, neighbors[3])]
        const low = this.rt('low', Mw, Mh, [fmt.rgba16f])
        p.prep.use()
          .tex('uSrc', src)
          .f('uSrcStep', 0.25 / Mw, 0.25 / Mh)
          .tex('uM0', neighbors[0]?.tex ?? center.tex)
          .tex('uM1', neighbors[1]?.tex ?? center.tex)
          .tex('uM2', center.tex)
          .tex('uM3', neighbors[2]?.tex ?? center.tex)
          .tex('uM4', neighbors[3]?.tex ?? center.tex)
          .fv('uW', weights)
          .f('uRangeInv', 1 / (2 * RANGE_SIGMA * RANGE_SIGMA))
        this.draw(low)

        // 2. Fast guided filter: коэффициенты в разрешении маски, применение — в полном
        const guided = m.refine && m.refineAmount > 0.001
        let abTex = low.t
        if (guided) {
          const r = Math.max(1, Math.round(m.refineRadius))
          const eps = Math.pow(10, -1.5 - 3 * m.refineDetail)
          const gf = this.rt('gf', Mw, Mh, [fmt.rgba32f, fmt.rgba32f, fmt.rgba32f, fmt.rgba32f])
          p.gfH.use().tex('uLow', low.t).i('uR', r)
          this.draw(gf)
          const ab0 = this.rt('ab0', Mw, Mh, [fmt.rgba32f])
          p.gfV.use().tex('uS0', gf.tex[0]).tex('uS1', gf.tex[1]).tex('uS2', gf.tex[2]).tex('uS3', gf.tex[3]).i('uR', r).f('uEps', eps)
          this.draw(ab0)
          const ab1 = this.rt('ab1', Mw, Mh, [fmt.rgba32f])
          p.box1.use().tex('uTex', ab0.t).i('uDir', 1, 0).i('uR', r)
          this.draw(ab1)
          const ab = this.rt('ab', Mw, Mh, [fmt.coef])
          p.box1.use().tex('uTex', ab1.t).i('uDir', 0, 1).i('uR', r)
          this.draw(ab)
          abTex = ab.t
        }

        p.refine.use()
          .tex('uSrc', src)
          .tex('uLow', low.t)
          .tex('uAB', abTex)
          .i('uGuided', guided ? 1 : 0)
          .f('uAmount', m.refineAmount)
          .f('uBlack', m.black)
          .f('uWhite', m.white)
        this.draw(alphaA)

        // 3. Поджать / расширить
        const alphaB = this.rt('alphaB', W, H, [fmt.r16f])
        const chokeR = Math.min(60, Math.round(Math.abs(m.choke) * scale))
        if (chokeR >= 1) {
          p.morph.use().tex('uTex', alphaA.t).i('uDir', 1, 0).i('uR', chokeR).i('uGrow', m.choke > 0 ? 1 : 0)
          this.draw(alphaB)
          p.morph.use().tex('uTex', alphaB.t).i('uDir', 0, 1).i('uR', chokeR).i('uGrow', m.choke > 0 ? 1 : 0)
          this.draw(alphaA)
        }

        // 4. Растушёвка
        const sigma = m.feather * scale
        if (sigma >= 0.25) {
          const r = Math.min(80, Math.ceil(sigma * 2.5))
          const inv = 1 / (2 * sigma * sigma)
          p.gauss.use().tex('uTex', alphaA.t).i('uDir', 1, 0).i('uR', r).f('uInv2s2', inv)
          this.draw(alphaB)
          p.gauss.use().tex('uTex', alphaB.t).i('uDir', 0, 1).i('uR', r).f('uInv2s2', inv)
          this.draw(alphaA)
        }
        this.keys.matte = matteKey
      }
      alphaTex = alphaA.t

      // 5. Очистка цвета краёв (оценка истинного цвета переднего плана)
      const needsFg = m.decontaminate > 0.005 && inp.view === 'cutout'
      if (needsFg) {
        const fgKey = `${matteKey}|${m.decontaminate}`
        const fg = this.rt('fg', W, H, [fmt.rgba16f])
        if (fgKey !== this.keys.fg) {
          const qW = Math.max(1, Math.ceil(W / 4))
          const qH = Math.max(1, Math.ceil(H / 4))
          const q0 = this.rt('q0', qW, qH, [fmt.rgba16f, fmt.rgba16f])
          const q1 = this.rt('q1', qW, qH, [fmt.rgba16f, fmt.rgba16f])
          p.fgDown.use().tex('uSrc', src).tex('uAlpha', alphaTex).f('uStep', 1 / W, 1 / H)
          this.draw(q0)
          const R1 = Math.max(2, Math.round(Math.max(qW, qH) * 0.045))
          p.box2.use().tex('uA', q0.tex[0]).tex('uB', q0.tex[1]).i('uDir', 1, 0).i('uR', R1)
          this.draw(q1)
          p.box2.use().tex('uA', q1.tex[0]).tex('uB', q1.tex[1]).i('uDir', 0, 1).i('uR', R1)
          this.draw(q0)

          const f0 = this.rt('f0', W, H, [fmt.rgba16f, fmt.rgba16f])
          const f1 = this.rt('f1', W, H, [fmt.rgba16f, fmt.rgba16f])
          p.fgEst.use().tex('uSrc', src).tex('uAlpha', alphaTex).tex('uBF', q0.tex[0]).tex('uBB', q0.tex[1])
          this.draw(f0)
          const R2 = Math.max(1, Math.round(Math.max(W, H) * 0.004))
          p.box2.use().tex('uA', f0.tex[0]).tex('uB', f0.tex[1]).i('uDir', 1, 0).i('uR', R2)
          this.draw(f1)
          p.box2.use().tex('uA', f1.tex[0]).tex('uB', f1.tex[1]).i('uDir', 0, 1).i('uR', R2)
          this.draw(f0)
          p.fgFinal.use()
            .tex('uSrc', src)
            .tex('uAlpha', alphaTex)
            .tex('uBF', f0.tex[0])
            .tex('uBB', f0.tex[1])
            .f('uStrength', m.decontaminate)
          this.draw(fg)
          this.keys.fg = fgKey
        }
        fgTex = fg.t
      }
    }

    // --- финальная сборка ---
    p.comp.use()
      .tex('uSrc', src)
      .tex('uAlpha', alphaTex)
      .tex('uFg', fgTex ?? src)
      .tex('uBgBlur', src)
      .tex('uBgImg', src)
      .tex('uTextB', src)
      .tex('uTextF', src)
      // Пока маски нет, «подсветка» показывает кадр как есть, а не заливает его целиком
      .i('uView', alphaTex === this.blackTex && inp.view === 'overlay' ? VIEW_CODE.original : VIEW_CODE[inp.view])
      .i('uBgMode', 4)
      .i('uUseFg', fgTex ? 1 : 0)
      .i('uHasTextB', 0)
      .i('uHasTextF', 0)
      .i('uChecker', inp.checker ? 1 : 0)
      .i('uFlipY', out ? 0 : 1)
      .f('uBgColor', 0, 0, 0)
      .f('uDim', 0)
      .f('uDesat', 0)
      .f('uImgXform', 1, 1, 0, 0)
    if (out) this.draw(out)
    else this.draw(null, W, H)
  }

  dispose() {
    const gl = this.gl
    for (const t of this.targets.values()) t.dispose()
    this.targets.clear()
    for (const t of this.maskTex.values()) gl.deleteTexture(t.tex)
    this.maskTex.clear()
    for (const t of [this.srcTex, this.blackTex]) gl.deleteTexture(t)
    gl.deleteVertexArray(this.vao)
  }
}
