/// Приёмка возможностей редактора: сценарий монтажёра мышью в настоящем Chrome (docs/GUIDE.md).
/// Главные условия меряют обещанное пользователю: точность, ровность, положение, длительность; «кадр отличается» — вспомогательное.
/// Обязательны h.strip и просмотр раскадровки глазами, для интерфейса — h.shot. Подготовка сцены и чтение результата — через хуки.
/// Файл e2e/v3-<тема>.mjs, образец v3-00-smoke.mjs. Запуск: node e2e/v3-<тема>.mjs | tail -30. Весь набор: pnpm smoke.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { finish, FIX, importFile, ok, open, OUT, section } from './lib.mjs'
import { writeStrip } from './strip.mjs'

export { ok, section, FIX, OUT }

/** Настоящая фотография для эффектов и цвета: берег и мост на закате. Папка вне git, поэтому файл создаётся при первом запуске. */
export function photoFile() {
  const file = path.join(FIX, 'photo.jpg')
  if (!fs.existsSync(file)) execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-Z', '1920', '/System/Library/Wallpapers/.default/DefaultAerial.jpg', '--out', file])
  return file
}

/**
 * Одна проверка этапа. run получает помощников `h`; ошибки в консоли и падение сценария считаются провалом сами.
 *   await smoke(async (h) => { await h.reset(); const id = await h.shape(); ... })
 */
export async function smoke(run, { viewport = { width: 1512, height: 1100 } } = {}) {
  const app = await open({ viewport })
  const { page, errors } = app
  const ev = (fn, arg) => page.evaluate(fn, arg)
  const ready = () => page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__effects && !!window.__project)
  await ready()

  const withMods = async (mods, run) => {
    const held = []
    try {
      for (const key of mods) { await page.keyboard.down(key); held.push(key) }
      return await run()
    } finally {
      for (const key of held.reverse()) await page.keyboard.up(key)
    }
  }

  const h = {
    page,
    ev,
    wait: (ms = 150) => page.waitForTimeout(ms),

    /** Доля кадра (0..1, от левого верхнего угла) → { x, y } экрана с текущим масштабом и сдвигом. */
    at: (x, y) => ev(({ x, y }) => {
      const s = window.__editor.getState()
      if (s.space.mode !== 'frame') throw new Error('h.at работает в виде «Камера»')
      const win = document.querySelector('[data-stage-window]').getBoundingClientRect()
      const box = window.__stageView.frameBox(win, s.project, s.stageView)
      return { x: win.left + box.left + x * box.w, y: win.top + box.top + y * box.h }
    }, { x, y }),

    /** Настоящее перетаскивание в долях кадра: h.drag([0.5, 0.5], [0.6, 0.5], { mods: ['Shift'] }). */
    drag: async (from, to, { steps = 12, mods = [] } = {}) => {
      const a = await h.at(...from), b = await h.at(...to)
      await page.mouse.move(a.x, a.y)
      await withMods(mods, async () => {
        await page.mouse.down()
        try { await page.mouse.move(b.x, b.y, { steps }) }
        finally { await page.mouse.up() }
      })
    },

    /** Настоящий клик в долях кадра с необязательными модификаторами. */
    clickAt: async (x, y, mods = []) => {
      const point = await h.at(x, y)
      await page.mouse.move(point.x, point.y)
      await withMods(mods, () => page.mouse.click(point.x, point.y))
    },

    /** Пустой проект заданного размера. Размытие в движении выключено: кадры сравниваются до байта. */
    reset: (size = [1080, 1350], fps = 30) => ev(({ size, fps }) => {
      window.__playback.pause()
      window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, stageView: { scale: null, ox: 0, oy: 0 } })
      window.__editor.getState().setProject({ width: size[0], height: size[1], fps, quality: 1, background: '#000000', motionBlur: false })
      window.__playback.seek(0)
    }, { size, fps }),

    /** Слой через фабрику `__project.new<Kind>Clip`: kind — 'Shape', 'Text', 'Line', 'Group', 'Null', 'Adjust'. Возвращает id. */
    add: (kind, partial = {}, values = {}) => ev(({ kind, partial, values }) => {
      const S = window.__editor.getState()
      const make = window.__project[`new${kind}Clip`]
      const c = kind === 'Adjust' ? make(S.project, 0, partial) : make(S.project, 0, { duration: 4, ...partial }, values)
      S.addClip(c)
      return c.id
    }, { kind, partial, values }),

    /** Прямоугольник по центру кадра: color — заливка 0..1, size — [ширина, высота] в единицах проекта. */
    shape: (color = [0.1, 0.35, 0.9, 1], size = [600, 600], values = {}) => h.add('Shape', {}, { fill: color, size: [size[0], size[1], 0], radius: 0, ...values }),

    text: (text = 'ТЕКСТ', values = {}, partial = {}) => h.add('Text', { text, ...partial }, values),

    /** Фотография по центру кадра, 4 секунды. */
    photo: async (file = photoFile()) => {
      const count = await ev(() => window.__editor.getState().clips.length)
      await importFile(page, file, count + 1)
      return ev(() => {
        const S = window.__editor, c = S.getState().clips.find(c => c.id === S.getState().selection.at(-1)), P = S.getState().project
        window.__keys.writeProp(c.id, 'position', [P.width / 2, P.height / 2, 0])
        S.getState().updateClip(c.id, { duration: 4 })
        return c.id
      })
    },

    /** Видео или другой файл из e2e/fixtures: слой с начала таймлайна. */
    media: async (file) => {
      const count = await ev(() => window.__editor.getState().clips.length)
      await importFile(page, file, count + 1)
      return ev(() => window.__editor.getState().selection.at(-1))
    },

    clip: (id) => ev((id) => {
      const c = window.__editor.getState().clips.find((c) => c.id === id)
      return c ? JSON.parse(JSON.stringify(c)) : null
    }, id),

    /** Поля слоя (не свойства с ключами): updateClip. */
    patch: (id, partial) => ev(({ id, partial }) => window.__editor.getState().updateClip(id, partial), { id, partial }),

    /** Значение свойства без ключей. path — как в реестре: 'opacity', 'fx:тип:id.ключ', … */
    set: (id, path, value) => ev(({ id, path, value }) => {
      const S = window.__editor.getState(), c = S.clips.find((c) => c.id === id)
      S.updateClip(id, { props: { ...c.props, [path]: { ...(c.props[path] ?? {}), v: value, keys: [] } } })
    }, { id, path, value }),

    /** Линейные ключи свойства: [[кадр, значение], …] в шкале слоя. */
    keys: (id, path, list) => ev(({ id, path, list }) => {
      const S = window.__editor.getState(), c = S.clips.find((c) => c.id === id)
      const keys = list.map(([f, v], i) => ({ id: `${id}-${path}-${i}`, f, v, ease: { kind: 'linear' } }))
      S.updateClip(id, { props: { ...c.props, [path]: { ...(c.props[path] ?? {}), v: list[0][1], keys } } })
    }, { id, path, list }),

    /** Эффект на слой. values — параметры по ключам описания. Возвращает id эффекта. */
    fx: async (id, type, values = {}) => {
      const fx = await ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
      ok(!!fx, `эффект «${type}» добавился`)
      if (fx) await h.fxSet(id, type, fx, values)
      return fx
    },

    fxSet: (id, type, fx, values) => ev(({ id, type, fx, values }) => {
      const S = window.__editor.getState(), c = S.clips.find((c) => c.id === id), props = { ...c.props }
      for (const k in values) props[`fx:${type}:${fx}.${k}`] = { v: values[k], keys: [] }
      S.updateClip(id, { props })
    }, { id, type, fx, values }),

    /** Описание эффекта из реестра: параметры, пресеты. null — эффекта нет. */
    fxDef: (type) => ev((type) => {
      const d = window.__fx.EFFECTS.find((e) => e.type === type)
      return d ? { name: d.name, category: d.category, params: d.params.map((p) => ({ key: p.key, label: p.label, type: p.type, def: p.def, group: p.group })), presets: (d.presets ?? []).map((p) => ({ label: p.label, values: p.values })) } : null
    }, type),

    select: (ids) => ev((ids) => window.__editor.getState().setSelection(ids), [].concat(ids)),

    /** Кадр n проекта в память страницы под именем name. */
    snap: (name, n = 0) => ev(async ({ name, n }) => {
      window.__snaps ??= {}
      window.__snaps[name] = await window.__frame.framePixels(n)
    }, { name, n }),

    /** Сколько каналов отличается и наибольшая разница, уровни 0..255. */
    diff: (a, b) => ev(({ a, b }) => {
      const A = window.__snaps[a].data, B = window.__snaps[b].data
      if (A.length !== B.length) return { max: 255, count: Math.max(A.length, B.length) }
      let max = 0, count = 0
      for (let i = 0; i < A.length; i++) { const d = Math.abs(B[i] - A[i]); if (d) { count++; if (d > max) max = d } }
      return { max, count }
    }, { a, b }),

    /** Пиксель снимка: x, y в долях кадра от левого верхнего угла. [r, g, b, a] 0..255. */
    px: (name, x, y) => ev(({ name, x, y }) => {
      const { data, W, H } = window.__snaps[name], i = ((H - 1 - Math.round(y * (H - 1))) * W + Math.round(x * (W - 1))) * 4
      return Array.from(data.slice(i, i + 4))
    }, { name, x, y }),

    /** Доля непустых пикселей и средний цвет снимка: быстрый ответ «в кадре что-то есть». */
    stats: (name) => ev((name) => {
      const { data } = window.__snaps[name]
      let lit = 0
      const sum = [0, 0, 0]
      for (let i = 0; i < data.length; i += 4) { if (data[i] + data[i + 1] + data[i + 2] > 12) lit++; sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2] }
      const n = data.length / 4
      return { lit: lit / n, mean: sum.map((v) => v / n) }
    }, name),

    same: async (a, b, msg) => {
      const d = await h.diff(a, b)
      return ok(d.count === 0, `${msg}: до байта${d.count ? ` — отличается ${d.count} каналов, до ${d.max} уровней` : ''}`)
    },

    differs: async (a, b, msg, min = 1) => {
      const d = await h.diff(a, b)
      return ok(d.count >= min, `${msg}: отличается ${d.count} каналов, до ${d.max} уровней`)
    },

    /** Кадр n как картинка e2e/out/<name>.png: его и смотреть глазами. Это кадр проекта, а не снимок интерфейса. */
    png: async (name, n = 0) => {
      const file = path.join(OUT, `${name}.png`)
      fs.writeFileSync(file, Buffer.from(await ev((n) => window.__frame.framePng(n), n), 'base64'))
      console.log(`  кадр ${n}: e2e/out/${name}.png`)
      return file
    },

    /** Кадры проекта через framePng, по порядку слева направо; под каждым — номер кадра и время в секундах. */
    strip: async (name, frames, options = {}) => {
      const tiles = await ev(async (frames) => {
        const fps = window.__editor.getState().project.fps || 30
        const tiles = []
        for (const n of frames) tiles.push({ png: await window.__frame.framePng(n), label: `Кадр ${n} · ${(n / fps).toFixed(3)} с` })
        return tiles
      }, frames)
      const file = await writeStrip(page, path.join(OUT, `${name}.png`), tiles, options)
      console.log(`  раскадровка: e2e/out/${name}.png (${frames.length} кадров)`)
      return file
    },
    /** Снимок окна редактора: для панели справа и холста. */
    shot: async (name) => {
      await app.shot(name)
      console.log(`  окно: e2e/out/${name}.png`)
    },

    /** Кадр n дважды и после прыжка на другой кадр — один и тот же до байта: в рендере нет случайного и накопленного. */
    stable: async (n, msg = `кадр ${n} повторяется`) => {
      await h.snap('_s1', n)
      await h.snap('_s2', n + 37)
      await h.snap('_s3', n)
      return h.same('_s1', '_s3', msg)
    },

    /** Кадры a и b различаются: анимация действительно идёт. */
    moves: async (a, b, msg = `кадры ${a} и ${b} различаются`) => {
      await h.snap('_m1', a)
      await h.snap('_m2', b)
      return h.differs('_m1', '_m2', msg)
    },

    /** Сохранение, перезагрузка страницы, тот же кадр до байта. */
    reloadKeeps: async (n = 0, msg = 'перезагрузка сохраняет кадр') => {
      await h.snap('_r1', n)
      const before = await ev(() => Array.from(window.__snaps._r1.data))
      await ev(() => window.__persist.flush())
      await page.reload()
      await ready()
      await page.waitForTimeout(600)
      await ready()
      await h.snap('_r2', n)
      const d = await ev((before) => {
        const B = window.__snaps._r2.data
        if (B.length !== before.length) return { max: 255, count: B.length }
        let max = 0, count = 0
        for (let i = 0; i < B.length; i++) { const d = Math.abs(B[i] - before[i]); if (d) { count++; if (d > max) max = d } }
        return { max, count }
      }, before)
      return ok(d.count === 0, `${msg}: до байта${d.count ? ` — отличается ${d.count} каналов, до ${d.max} уровней` : ''}`)
    },

    /** Отмена возвращает прежнее состояние слоёв: число шагов — сколько действий отменить. */
    undo: (steps = 1) => ev((steps) => { for (let i = 0; i < steps; i++) window.__history.undo() }, steps),
  }

  try {
    await run(h)
  } catch (e) {
    ok(false, `сценарий упал: ${String(e?.stack ?? e).slice(0, 600)}`)
  }
  ok(errors.length === 0, `нет ошибок в консоли${errors.length ? `: ${errors[0].slice(0, 240)}` : ''}`)
  await app.close()
  finish()
}
