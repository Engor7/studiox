/// Стоп-кадр в разрешении исходника: тот же цветовой путь и вырез, что у холста.
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny'
import { createGL, Renderer } from '../gl/Renderer'
import { createImageTexture, formats, Program, Target } from '../gl/core'
import { frameAt } from './frames'
import { masks } from './masks'
import { srcTime } from './project'
import { formatTC } from './timecode'
import type { Subject, VideoAsset, VideoClip } from './types'

// VideoSample хранит поворот отдельно: toCanvasImageSource возвращает неповёрнутые пиксели.
const ORIENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform int uRotation, uFlip;
out vec4 o;
void main() {
  vec2 p = vUv;
  if (uFlip == 1) p.x = 1.0 - p.x;
  if (uRotation == 90) p = vec2(p.y, 1.0 - p.x);
  else if (uRotation == 180) p = 1.0 - p;
  else if (uRotation == 270) p = vec2(1.0 - p.y, p.x);
  o = texture(uTex, p);
}`

export async function captureFrame(clip: VideoClip, asset: VideoAsset, t: number, subjects: Subject[]): Promise<File> {
  const time = Math.max(0, srcTime(clip, t))
  const frame = frameAt(asset.frameTimes, time)
  const list = subjects.filter((s) => s.clipId === clip.id)
  if (clip.cutout?.applied && !masks.union(list, frame)) throw new Error('На этом кадре вырез ещё считается')
  const input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS })
  let release = () => {}
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('В файле нет видеодорожки')
    const sample = await new VideoSampleSink(track).getSample(time)
    if (!sample) throw new Error('Не удалось прочитать кадр видео')
    try {
      const w = sample.displayWidth
      const h = sample.displayHeight
      const canvas = new OffscreenCanvas(w, h)
      const gl = createGL(canvas)
      let renderer: Renderer | undefined
      let target: Target | undefined
      let oriented: Target | undefined
      let program: Program | undefined
      let vao: WebGLVertexArrayObject | undefined
      let texture: WebGLTexture | undefined
      let fb: WebGLFramebuffer | undefined
      release = () => {
        renderer?.dispose()
        target?.dispose()
        oriented?.dispose()
        program?.dispose()
        if (vao) gl.deleteVertexArray(vao)
        if (texture) gl.deleteTexture(texture)
        if (fb) gl.deleteFramebuffer(fb)
        gl.getExtension('WEBGL_lose_context')?.loseContext()
      }
      const image = sample.toCanvasImageSource()
      texture = createImageTexture(gl)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image)
      fb = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      const fmt = formats(gl, !!gl.getExtension('OES_texture_float_linear'))
      if (sample.rotation || sample.flip) {
        oriented = new Target(gl, w, h, [fmt.rgba8])
        program = new Program(gl, ORIENT, 'still-orient')
        vao = gl.createVertexArray()!
        gl.bindVertexArray(vao)
        program.use().tex('uTex', texture).i('uRotation', sample.rotation).i('uFlip', sample.flip ? 1 : 0)
        gl.bindFramebuffer(gl.FRAMEBUFFER, oriented.fb)
        gl.viewport(0, 0, w, h)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
      // В текстуре строка 0 — верх: readPixels читается в PNG без переворота.
      const data = new Uint8ClampedArray(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
      const png = new OffscreenCanvas(w, h)
      const ctx = png.getContext('2d')!
      if (clip.cutout?.applied) {
        // У повёрнутого видео передаём вырезу уже ориентированные пиксели без преобразования цвета.
        if (oriented) ctx.putImageData(new ImageData(data, w, h), 0, 0)
        renderer = new Renderer(canvas, { gl })
        target = new Target(gl, w, h, [fmt.rgba8])
        renderer.render({
          source: oriented ? png : image, sourceKey: frame,
          sourceWidth: w, sourceHeight: h, width: w, height: h,
          maskIndex: frame, maskGeneration: masks.generation,
          getMask: (i) => masks.union(list, i), matte: clip.cutout.matte,
          view: 'cutout', checker: false,
        }, target)
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb)
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3]
          for (let j = 0; j < 3; j++) data[i + j] = a ? Math.round(data[i + j] * 255 / a) : 0
        }
      }
      ctx.putImageData(new ImageData(data, w, h), 0, 0)
      const blob = await png.convertToBlob({ type: 'image/png' })
      const name = `${asset.name.replace(/\.[^.]+$/, '')} кадр ${formatTC(time, asset.fps)}.png`.replace(/[:/]/g, '-')
      return new File([blob], name, { type: 'image/png' })
    } finally {
      sample.close()
    }
  } finally {
    release()
    input.dispose()
  }
}
