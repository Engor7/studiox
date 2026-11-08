export type GL = WebGL2RenderingContext

export const FULLSCREEN_VS = /* glsl */ `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

function compile(gl: GL, type: GLenum, src: string, label: string) {
  const sh = gl.createShader(type)!
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh)
    gl.deleteShader(sh)
    throw new Error(`Shader "${label}" compile error:\n${log}`)
  }
  return sh
}

export class Program {
  readonly prog: WebGLProgram
  private locs = new Map<string, WebGLUniformLocation | null>()
  private unit = 0

  constructor(
    private gl: GL,
    fs: string,
    readonly label: string,
    vsSource: string = FULLSCREEN_VS,
  ) {
    const vs = compile(gl, gl.VERTEX_SHADER, vsSource, `${label}.vs`)
    const f = compile(gl, gl.FRAGMENT_SHADER, fs, label)
    const prog = gl.createProgram()!
    gl.attachShader(prog, vs)
    gl.attachShader(prog, f)
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`Program "${label}" link error:\n${gl.getProgramInfoLog(prog)}`)
    }
    gl.deleteShader(vs)
    gl.deleteShader(f)
    this.prog = prog
  }

  use() {
    this.gl.useProgram(this.prog)
    this.unit = 0
    return this
  }

  private loc(name: string) {
    let l = this.locs.get(name)
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.prog, name)
      this.locs.set(name, l)
    }
    return l
  }

  f(name: string, ...v: number[]) {
    const l = this.loc(name)
    if (!l) return this
    const gl = this.gl
    if (v.length === 1) gl.uniform1f(l, v[0])
    else if (v.length === 2) gl.uniform2f(l, v[0], v[1])
    else if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2])
    else gl.uniform4f(l, v[0], v[1], v[2], v[3])
    return this
  }

  i(name: string, ...v: number[]) {
    const l = this.loc(name)
    if (!l) return this
    if (v.length === 1) this.gl.uniform1i(l, v[0])
    else this.gl.uniform2i(l, v[0], v[1])
    return this
  }

  m3(name: string, m: Float32Array) {
    const l = this.loc(name)
    if (l) this.gl.uniformMatrix3fv(l, false, m)
    return this
  }

  fv(name: string, arr: number[]) {
    const l = this.loc(name)
    if (l) this.gl.uniform1fv(l, arr)
    return this
  }

  tex(name: string, tex: WebGLTexture) {
    const gl = this.gl
    const l = this.loc(name)
    if (!l) return this
    gl.activeTexture(gl.TEXTURE0 + this.unit)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.uniform1i(l, this.unit)
    this.unit++
    return this
  }

  dispose() {
    this.gl.deleteProgram(this.prog)
  }
}

export interface TexFormat {
  internal: GLenum
  format: GLenum
  type: GLenum
  filter: GLenum
}

export function formats(gl: GL, floatLinear: boolean) {
  return {
    r8: { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR },
    rgba8: { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR },
    r16f: { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT, filter: gl.LINEAR },
    rgba16f: { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, filter: gl.LINEAR },
    rgba32f: { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST },
    /** Фильтруемый формат максимальной точности (для коэффициентов guided filter). */
    coef: floatLinear
      ? { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.LINEAR }
      : { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, filter: gl.LINEAR },
  } satisfies Record<string, TexFormat>
}

export function createTexture(gl: GL, w: number, h: number, f: TexFormat) {
  const tex = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f.filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f.filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, f.internal, w, h, 0, f.format, f.type, null)
  return tex
}

/** Пустая текстура для загрузки изображений (размер задаётся при texImage2D). */
export function createImageTexture(gl: GL, filter: GLenum = gl.LINEAR) {
  const tex = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return tex
}

/** Framebuffer с одним или несколькими (MRT) цветовыми вложениями. */
export class Target {
  readonly fb: WebGLFramebuffer
  readonly tex: WebGLTexture[]

  constructor(
    private gl: GL,
    readonly w: number,
    readonly h: number,
    fmts: TexFormat[],
  ) {
    this.fb = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb)
    this.tex = fmts.map((f, i) => {
      const t = createTexture(gl, w, h, f)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)
      return t
    })
    gl.drawBuffers(fmts.map((_, i) => gl.COLOR_ATTACHMENT0 + i))
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`Framebuffer incomplete: 0x${status.toString(16)}`)
    }
  }

  get t() {
    return this.tex[0]
  }

  dispose() {
    this.gl.deleteFramebuffer(this.fb)
    for (const t of this.tex) this.gl.deleteTexture(t)
  }
}
