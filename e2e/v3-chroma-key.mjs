/// «Хромакей»: фон вырезается пипеткой по кадру, ⇧ добавляет оттенок фона, ⌥ оставляет цвет объектом; маска, край, отсвет.
/// Числа — на картинке с известной маской: серое и тень на фоне дают ровно свою непрозрачность, вырезанный слой поверх цвета фона
/// повторяет исходник. Глазами — настоящее фото на зелёном (волосы, тени, бирюзовая рубашка) и видео из него.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, psnrOf } from './lib.mjs'
import { FIX, OUT, ok, section, smoke } from './smoke.mjs'

/** Настоящее фото на зелёном фоне: Wikimedia Commons, «Girl in front of a green background», CC BY 2.0 (PictureYouth). Вне git */
function girlFile() {
  const file = path.join(FIX, 'chroma-girl.jpg')
  if (!fs.existsSync(file)) execFileSync('curl', ['-sSL', '-A', 'studiox-test/1.0', '-o', file, 'https://upload.wikimedia.org/wikipedia/commons/c/c2/Girl_in_front_of_a_green_background.jpg'])
  return file
}

/** Видео из того же фото: лёгкий наезд, H.264 4:2:0 — настоящие сжатие и цвет вполовину разрешения */
function girlVideo() {
  const file = path.join(FIX, 'chroma-girl.mp4')
  if (!fs.existsSync(file)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', girlFile(), '-t', '2', '-r', '30', '-vf', "scale=1280:1920,zoompan=z='1+0.0015*on':d=1:s=640x960:fps=30", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', file])
  return file
}

// Цвет фона картинки с известной маской — не тот, что у эффекта по умолчанию: пипетка должна его найти
const K = [40, 170, 80]
const W = 640, H = 360
const BOX = {
  gray: [40, 40, 100, 100],   // серый 50% — непрозрачность ровно 0,5
  shadow: [180, 40, 100, 100], // чёрный 40% — тень на фоне
  blue: [320, 40, 100, 100],   // плотный синий
  smoke: [460, 40, 100, 100],  // белый дым 30%
  dark: [40, 200, 160, 120],   // фон в тени: 80% цвета фона
  white: [260, 200, 120, 120], // белый квадрат для края
  hair: [460, 200, 100, 100],  // волосы в зелёном отсвете (как на настоящем фото)
}
const mid = (b) => [b[0] + b[2] / 2, b[1] + b[3] / 2]
// Поворот вокруг серой оси, как в эффекте: цвет фона на место зелёного
function turned(c, k) {
  const x = k[0] - (k[1] + k[2]) / 2, y = (Math.sqrt(3) / 2) * (k[1] - k[2]), a = (2 * Math.PI) / 3 - Math.atan2(y, x)
  const cs = Math.cos(a), t = (1 - cs) / 3, q = Math.sin(a) / Math.sqrt(3)
  return { r: (cs + t) * c[0] + (t - q) * c[1] + (t + q) * c[2], g: (t + q) * c[0] + (cs + t) * c[1] + (t - q) * c[2], b: (t - q) * c[0] + (t + q) * c[1] + (cs + t) * c[2], axis: [t + q, cs + t, t - q] }
}

await smoke(async (h) => {
  const { page } = h
  page.setDefaultTimeout(8000)
  const fxPath = (fx, key) => `fx:chromaKey:${fx}.${key}`
  const val = async (id, fx, key) => (await h.clip(id)).props[fxPath(fx, key)].v
  /** Пиксель снимка в целых координатах кадра, сверху вниз */
  const pix = (name, x, y) => h.ev(({ name, x, y }) => {
    const { data, W, H } = window.__snaps[name], i = ((H - 1 - y) * W + x) * 4
    return Array.from(data.slice(i, i + 3))
  }, { name, x, y })
  /** Непрозрачность и цвет слоя: тот же кадр на чёрном и на белом фоне проекта */
  const both = async (tag) => {
    await h.ev(() => window.__editor.getState().setProject({ background: '#000000' }))
    await h.snap(`${tag}-k`)
    await h.ev(() => window.__editor.getState().setProject({ background: '#ffffff' }))
    await h.snap(`${tag}-w`)
    await h.ev(() => window.__editor.getState().setProject({ background: '#000000' }))
  }
  const alphaAt = async (tag, x, y) => {
    const k = await pix(`${tag}-k`, x, y), w = await pix(`${tag}-w`, x, y)
    return { a: 1 - (w[0] - k[0] + w[1] - k[1] + w[2] - k[2]) / 3 / 255, c: k }
  }

  section('Картинка с известной маской')
  await h.reset([W, H])
  const png = await h.ev(({ K, BOX, W, H }) => {
    const cv = document.createElement('canvas')
    cv.width = W
    cv.height = H
    const g = cv.getContext('2d')
    const fill = (style, [x, y, w, h]) => { g.fillStyle = style; g.fillRect(x, y, w, h) }
    fill(`rgb(${K})`, [0, 0, W, H])
    fill('rgba(128,128,128,0.5)', BOX.gray)
    fill('rgba(0,0,0,0.4)', BOX.shadow)
    fill('rgb(30,60,220)', BOX.blue)
    fill('rgba(255,255,255,0.3)', BOX.smoke)
    fill(`rgb(${K.map((v) => Math.round(v * 0.8))})`, BOX.dark)
    fill('#fff', BOX.white)
    fill('rgb(108,122,34)', BOX.hair)
    return cv.toDataURL('image/png').split(',')[1]
  }, { K, BOX, W, H })
  const synth = path.join(OUT, 'chroma-synth.png')
  fs.writeFileSync(synth, Buffer.from(png, 'base64'))
  const src = await h.media(synth)
  await h.ev((id) => window.__keys.writeProp(id, 'position', [320, 180, 0]), src)
  await h.snap('plain')
  const plainBlue = await pix('plain', ...mid(BOX.blue))
  ok(plainBlue.join() === '30,60,220', `слой лёг пиксель в пиксель: ${plainBlue}`)
  const fx = await h.fx(src, 'chromaKey', { key: [...K.map((v) => v / 255), 1], clean: 0, solid: 0, warm: 0 })
  await both('lin')
  const bg = await alphaAt('lin', 600, 20)
  ok(bg.a === 0 && bg.c.join() === '0,0,0', `фон: прозрачно до байта (${bg.a}, ${bg.c})`)
  // Канвас округлил смесь до байта: «зелёность» сдвинута на полуровень из её 0,6·255 — до 2 уровней непрозрачности
  const gray = await alphaAt('lin', ...mid(BOX.gray))
  ok(Math.abs(gray.a * 255 - 127.5) <= 2, `серый 50%: непрозрачность ${(gray.a * 255).toFixed(1)}/255`)
  ok(gray.c.every((v) => Math.abs(v - 64) <= 2), `серый 50%: цвет без фона ${gray.c} (ожидалось 64)`)
  const shadow = await alphaAt('lin', ...mid(BOX.shadow))
  ok(Math.abs(shadow.a * 255 - 102) <= 2 && shadow.c.every((v) => v <= 1), `тень 40%: чёрная, непрозрачность ${(shadow.a * 255).toFixed(1)}/255`)
  const blue = await alphaAt('lin', ...mid(BOX.blue))
  ok(blue.a === 1 && blue.c.join() === '30,60,220', `синий не тронут до байта: ${blue.c}, ${blue.a}`)
  const smoke = await alphaAt('lin', ...mid(BOX.smoke))
  ok(Math.abs(smoke.a * 255 - 76.5) <= 2 && smoke.c.every((v) => Math.abs(v - 76.5) <= 2), `белый дым 30%: непрозрачность ${(smoke.a * 255).toFixed(1)}/255, белый без зелени ${smoke.c}`)
  const hex = '#' + K.map((v) => v.toString(16).padStart(2, '0')).join('')
  await h.ev((hex) => window.__editor.getState().setProject({ background: hex }), hex)
  await h.snap('over-key')
  await h.ev(() => window.__editor.getState().setProject({ background: '#000000' }))
  const back = await h.ev(() => {
    const A = window.__snaps['over-key'].data, B = window.__snaps.plain.data
    let max = 0
    for (let i = 0; i < A.length; i += 4) for (let k = 0; k < 3; k++) max = Math.max(max, Math.abs(A[i + k] - B[i + k]))
    return max
  })
  ok(back <= 2, `вырезанный слой поверх цвета фона повторяет исходник: до ${back} уровней`)

  section('Пороги и отсвет')
  const dark = await alphaAt('lin', ...mid(BOX.dark))
  ok(Math.abs(dark.a - 0.2) <= 0.01, `фон в тени при «Чистке» 0 — полупрозрачная тень: ${dark.a.toFixed(3)}`)
  await h.fxSet(src, 'chromaKey', fx, { clean: 0.25 })
  await both('clean')
  ok((await alphaAt('clean', ...mid(BOX.dark))).a === 0, '«Чистка фона» 25% убирает фон в тени до нуля')
  await h.fxSet(src, 'chromaKey', fx, { clean: 0, solid: 0.6 })
  await both('solid')
  ok((await alphaAt('solid', ...mid(BOX.gray))).a === 1, '«Плотность объекта» 60% делает серое 50% плотным')
  await h.fxSet(src, 'chromaKey', fx, { solid: 0, warm: 1 })
  await both('warm')
  const hair = (await alphaAt('warm', ...mid(BOX.hair))).c
  const t = turned([108, 122, 34], K), want = [108, 122, 34].map((v, i) => v - (t.g - (t.r + t.b) / 2) * t.axis[i])
  ok(hair.every((v, i) => Math.abs(v - want[i]) <= 1), `«С волос и кожи»: зелёный отсвет снят по формуле ${hair} ≈ ${want.map(Math.round)}`)
  ok((await alphaAt('warm', ...mid(BOX.blue))).c.join() === '30,60,220', 'синий при этом не тронут')
  ok((await alphaAt('lin', ...mid(BOX.hair))).c.join() === '108,122,34', 'без «С волос и кожи» тёплое не тронуто')

  section('Край')
  const edge = async (tag) => {
    await both(tag)
    const y = mid(BOX.white)[1], row = []
    for (let x = BOX.white[0] - 12; x <= BOX.white[0] + 12; x++) row.push((await alphaAt(tag, x, y)).a)
    // Где непрозрачность переходит 0,5: середина края, в пикселях от левой стороны квадрата
    const i = row.findIndex((a) => a >= 0.5)
    const at = i - 1 + (0.5 - row[i - 1]) / (row[i] - row[i - 1]) + 0.5 - 12
    const lo = row.findIndex((a) => a >= 0.1), hi = row.findIndex((a) => a >= 0.9)
    return { at, width: hi - lo }
  }
  const sharp = await edge('e0')
  await h.fxSet(src, 'chromaKey', fx, { shrink: 3 })
  const shrunk = await edge('e1')
  await h.fxSet(src, 'chromaKey', fx, { shrink: -3 })
  const grown = await edge('e2')
  ok(Math.abs(sharp.at) <= 0.5 && Math.abs(shrunk.at - 3) <= 0.5 && Math.abs(grown.at + 3) <= 0.5, `«Сжать край» ±3: край на ${sharp.at.toFixed(2)} → ${shrunk.at.toFixed(2)} и ${grown.at.toFixed(2)} px`)
  const grownColor = (await alphaAt('e2', BOX.white[0] - 2, mid(BOX.white)[1])).c
  ok(grownColor.every((v) => v >= 250), `расширенный край — цвет объекта, а не фона: ${grownColor}`)
  await h.fxSet(src, 'chromaKey', fx, { shrink: 0, soften: 10 })
  const soft = await edge('e3')
  // Растушёвка — ширина перехода, как у масок: σ = 10/√20, от 10% до 90% — 2,563σ ≈ 5,7 px, по целым пикселям ±1
  ok(Math.abs(sharp.width) <= 1 && Math.abs(soft.width - 5.7) <= 1 && Math.abs(soft.at) <= 0.5, `«Растушёвка» 10: переход ${soft.width} px вокруг того же края (${soft.at.toFixed(2)})`)
  await h.fxSet(src, 'chromaKey', fx, { soften: 0 })

  section('Без цвета фона — кадр до байта')
  await h.fxSet(src, 'chromaKey', fx, { key: [0.5, 0.5, 0.5, 1] })
  await h.snap('gray-key')
  await h.same('plain', 'gray-key', 'серый цвет фона ничего не вырезает')
  await h.reset([W, H])
  await h.shape([0.1, 0.35, 0.9, 1], [300, 200])
  await h.snap('shape')
  const shape = await h.ev(() => window.__editor.getState().clips[0].id)
  await h.fx(shape, 'chromaKey')
  await h.snap('shape-key')
  await h.same('shape', 'shape-key', 'слой без зелёного с ключом не меняется (шейдер исполняется)')
  await h.fx(shape, 'gaussBlur')
  const order = await h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.map((e) => e.type), shape)
  ok(order.join() === 'chromaKey,gaussBlur', `новый эффект встаёт после хромакея: ${order}`)
  await h.fx(shape, 'chromaKey')
  const order2 = await h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.map((e) => e.type), shape)
  ok(order2[0] === 'chromaKey', `хромакей встаёт первым в стеке: ${order2}`)

  section('Мышью: эффект из поиска, пипетка, ⇧, ⌥, маска')
  await h.reset([W, H])
  const layer = await h.media(synth)
  await h.ev((id) => window.__keys.writeProp(id, 'position', [320, 180, 0]), layer)
  await h.select(layer)
  await page.locator('[data-side-tab="effects"]').click()
  if (await page.locator('[data-fx-search]').count() === 0) await page.locator('[data-fx-list-toggle]').click()
  await page.locator('[data-fx-search]').fill('')
  await page.locator('[data-fx-search]').click()
  await page.keyboard.type('зеленый фон')
  await h.wait(100)
  const found = await page.locator('[data-fx-add]').evaluateAll((els) => els.map((e) => e.dataset.fxAdd))
  ok(found.join() === 'Хромакей', `поиск «зеленый фон» находит хромакей: ${found}`)
  await page.locator('[data-fx-search]').fill('')
  await page.locator('[data-fx-search]').click()
  await page.keyboard.type('green screen')
  await h.wait(100)
  await page.locator('[data-fx-add="Хромакей"]').click()
  const key = await h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.find((e) => e.type === 'chromaKey')?.id, layer)
  ok(!!key, 'хромакей добавлен кнопкой')
  await h.wait(300)
  await h.shot('v3-chroma-card')
  const pick = page.locator('[data-key-pick]')
  await pick.click()
  await h.clickAt(0.95, 0.06)
  const picked = await val(layer, key, 'key')
  ok(picked.slice(0, 3).every((v, i) => Math.abs(v * 255 - K[i]) <= 0.5), `пипетка взяла цвет фона: ${picked.map((v) => Math.round(v * 255))}`)
  ok(await page.locator('[data-hsl-picker]').count() === 0, 'обычный клик закрывает пипетку')
  await both('picked')
  ok((await alphaAt('picked', 600, 20)).a === 0, 'фон вырезан сразу')
  const shaded = (await alphaAt('picked', ...mid(BOX.dark))).a
  ok(shaded > 0.05 && shaded < 0.15, `фон в тени при пороге по умолчанию — лёгкая тень: ${shaded.toFixed(3)}`)
  await pick.click()
  const [dx, dy] = mid(BOX.dark)
  const point = await h.at(dx / W, dy / H)
  await page.mouse.move(point.x, point.y)
  await page.keyboard.down('Shift')
  await page.mouse.move(point.x + 1, point.y)
  await h.wait(100)
  const tipText = await page.locator('[data-hsl-picker] ~ div').innerText()
  ok(/\+ оттенок/.test(tipText), `под лупой с ⇧: «${tipText.replace(/\s+/g, ' ')}»`)
  await h.shot('v3-chroma-picking')
  await page.mouse.click(point.x + 1, point.y)
  await page.keyboard.up('Shift')
  const shade = await val(layer, key, 'key2')
  ok(shade.slice(0, 3).every((v, i) => Math.abs(v * 255 - Math.round(K[i] * 0.8)) <= 0.5), `⇧ + клик добавил оттенок фона: ${shade.map((v) => Math.round(v * 255))}`)
  ok(await page.locator('[data-hsl-picker]').count() === 1 && await page.locator('[data-key-hint]').isVisible(), 'с ⇧ пипетка остаётся, подсказка видна')
  ok(await page.locator(`[data-prop="${fxPath(key, 'key2')}"]`).isVisible(), 'оттенок появился строкой в карточке')
  await both('shift')
  ok((await alphaAt('shift', dx, dy)).a === 0, 'фон в тени вырезан оттенком')
  // Дым 30% над светлым фоном: ближе к главному цвету, тёмный оттенок его не съедает — непрозрачность по порогам, (0,3 − 0,15) / 0,6
  const smokeShift = (await alphaAt('shift', ...mid(BOX.smoke))).a
  ok(Math.abs(smokeShift - 0.25) <= 0.01, `дым над светлым фоном после оттенка остаётся: ${smokeShift.toFixed(3)}`)
  const g0 = await alphaAt('shift', ...mid(BOX.gray))
  ok(g0.a < 1, `серое 50% до ⌥ полупрозрачно: ${g0.a.toFixed(3)}`)
  await h.clickAt(...mid(BOX.gray).map((v, i) => v / [W, H][i]), ['Alt'])
  await both('alt')
  ok((await alphaAt('alt', ...mid(BOX.gray))).a === 1, `⌥ + клик: серое стало плотным (Плотность ${Math.round((await val(layer, key, 'solid')) * 100)}%)`)
  ok((await alphaAt('alt', 600, 20)).a === 0, 'фон при этом вырезан')
  await page.keyboard.press('Escape')
  ok(await page.locator('[data-hsl-picker]').count() === 0, 'Esc закрывает пипетку')
  await page.keyboard.press('Meta+z')
  ok(Math.abs((await val(layer, key, 'solid')) - 0.25) < 1e-9, 'одна отмена возвращает плотность')
  await page.keyboard.press('Meta+z')
  ok((await val(layer, key, 'key2')).join() === '0,0,0,1', 'вторая отмена убирает оттенок')
  await page.keyboard.press('Meta+Shift+z')
  await page.keyboard.press('Meta+Shift+z')
  ok((await val(layer, key, 'key2')).slice(0, 3).join() === shade.slice(0, 3).join(), 'повтор возвращает оттенок и плотность')
  const row = page.locator(`[data-prop="${fxPath(key, 'key2')}"]`)
  await row.hover()
  await page.locator(`[data-key-shade-remove="${fxPath(key, 'key2')}"]`).click()
  ok(await row.count() === 0 && (await val(layer, key, 'key2')).join() === '0,0,0,1', '× убирает оттенок')
  await page.keyboard.press('Meta+z')
  await h.snap('before-matte')
  const hash = (name) => h.ev((name) => {
    let x = 2166136261
    for (const v of window.__snaps[name].data) x = Math.imul(x ^ v, 16777619)
    return x >>> 0
  }, name)
  const saved = await hash('before-matte')
  await page.locator('[data-key-matte]').click()
  await h.wait(250)
  await h.shot('v3-chroma-matte')
  const box = await page.locator('[data-stage-input]').boundingBox()
  const stageAt = async (fx, fy) => {
    const p = await h.at(fx, fy)
    const shot = await page.screenshot({ clip: { x: p.x - 0.5, y: p.y - 0.5, width: 1, height: 1 } })
    return h.ev(async (b64) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const cv = document.createElement('canvas')
      cv.width = img.width
      cv.height = img.height
      cv.getContext('2d').drawImage(img, 0, 0)
      return Array.from(cv.getContext('2d').getImageData(0, 0, 1, 1).data.slice(0, 3))
    }, shot.toString('base64'))
  }
  ok(!!box, 'холст на месте')
  const mBg = await stageAt(0.95, 0.06), mBlue = await stageAt(mid(BOX.blue)[0] / W, mid(BOX.blue)[1] / H)
  ok(mBg.every((v) => v <= 2) && mBlue.every((v) => v >= 253), `«Маска» на холсте: фон чёрный ${mBg}, объект белый ${mBlue}`)
  await h.snap('during-matte')
  await h.same('before-matte', 'during-matte', 'просмотр маски не попадает в кадр проекта')
  await page.locator('[data-key-matte]').click()
  ok(await h.ev(() => window.__editor.getState().fxPreview === null), 'второе нажатие возвращает обычный вид')
  await h.ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction((id) => window.__editor?.getState().clips.some((c) => c.id === id), layer)
  await h.wait(500)
  await h.snap('reloaded')
  ok(await hash('reloaded') === saved && (await val(layer, key, 'key2')).slice(0, 3).join() === shade.slice(0, 3).join(), 'перезагрузка сохраняет цвет фона, оттенок и кадр до байта')

  section('Настоящее фото: волосы, тени, бирюза')
  await h.reset([640, 960])
  const beach = await h.photo()
  await h.set(beach, 'scale', [1.9, 1.9, 1])
  const girl = await h.media(girlFile())
  await h.ev((id) => {
    window.__keys.writeProp(id, 'position', [320, 480, 0])
    window.__keys.writeProp(id, 'scale', [1, 1, 1])
    window.__editor.getState().updateClip(id, { duration: 4 })
  }, girl)
  await h.select(girl)
  await page.keyboard.press('Meta+e')
  await page.keyboard.type('хромакей')
  await page.keyboard.press('Enter')
  const gfx = await h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.find((e) => e.type === 'chromaKey')?.id, girl)
  ok(!!gfx, '⌘E → «хромакей» → Enter')
  await h.wait(300)
  await page.locator('[data-key-pick]').click()
  await h.clickAt(0.1, 0.12)
  // Непрозрачность самого слоя — без подложки
  await h.patch(beach, { hidden: true })
  await both('girl')
  await h.patch(beach, { hidden: false })
  const corners = [[20, 20], [620, 40], [40, 900], [600, 700], [120, 520]]
  const left = []
  for (const [x, y] of corners) left.push((await alphaAt('girl', x, y)).a)
  ok(left.every((a) => a === 0), `зелёный фон и тени на нём ушли: ${left.map((a) => a.toFixed(2))}`)
  const body = [[330, 260], [360, 600], [480, 500], [300, 860], [275, 380]]
  const kept = []
  for (const [x, y] of body) kept.push((await alphaAt('girl', x, y)).a)
  ok(kept.every((a) => a === 1), `лицо, бирюзовая рубашка, волосы, джинсы плотные: ${kept.map((a) => a.toFixed(2))}`)
  const greenLeft = await h.ev(() => {
    const { data, W, H } = window.__snaps['girl-k']
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (data[i + 1] > data[i] + 30 && data[i + 1] > data[i + 2] + 30) n++
    return n / (W * H)
  })
  ok(greenLeft < 0.0005, `зелёных пикселей не осталось: ${(greenLeft * 100).toFixed(3)}%`)
  await h.png('v3-chroma-girl')
  await h.shot('v3-chroma-girl-panel')

  section('Видео: превью = экспорт, кадры ровные')
  await h.reset([640, 960])
  const beach2 = await h.photo()
  await h.set(beach2, 'scale', [1.9, 1.9, 1])
  const vid = await h.media(girlVideo())
  await h.ev((id) => {
    window.__keys.writeProp(id, 'position', [320, 480, 0])
    window.__keys.writeProp(id, 'scale', [1, 1, 1])
  }, vid)
  await h.patch(beach2, { duration: 2 })
  const vfx = await h.fx(vid, 'chromaKey', { key: [80 / 255, 215 / 255, 100 / 255, 1], shrink: 1, soften: 2 })
  ok(!!vfx, 'хромакей на видео')
  await h.strip('v3-chroma-video', [0, 15, 30, 45, 59])
  await h.stable(30)
  const mp4 = await exportTo(page, 'v3-chroma-video')
  exportFrame(mp4, 30, path.join(OUT, 'v3-chroma-export-30.png'))
  await h.png('v3-chroma-preview-30', 30)
  const psnr = psnrOf(path.join(OUT, 'v3-chroma-export-30.png'), path.join(OUT, 'v3-chroma-preview-30.png'))
  // Экспорт сжат H.264 заново: сверка по PSNR, как у остальных проверок экспорта. Соседние кадры с наездом дают около 30 дБ
  ok(psnr > 34, `экспорт совпадает с превью: PSNR ${psnr.toFixed(1)} дБ`)
})
