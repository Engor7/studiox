/// На увеличенном таймлайне плейхед остаётся в кадре при плавном перелистывании.
import path from 'node:path'
import { fixtures } from './lib.mjs'
import { ok, OUT, section, smoke } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

await smoke(async h => {
  const { ev, page } = h
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await h.reset([640, 360])
  await h.media(fixtures().video)
  const play = page.locator('[data-play]')
  const scroll = page.locator('[data-timeline-scroll]')
  const left = () => scroll.evaluate(el => el.scrollLeft)
  const prepare = async speed => {
    await ev(zoom => {
      window.__playback.pause()
      window.__playback.seek(0)
      window.__editor.setState({ zoom, loopPlayback: false })
    }, speed)
    await h.wait(200)
    const width = await scroll.evaluate((el, speed) => {
      el.scrollLeft = 0
      const width = el.clientWidth - window.__editor.getState().labelWidth
      window.__playback.seek((width - 10) / speed - .35)
      return width
    }, speed)
    await h.wait(150)
    return width
  }

  section('Переход во время воспроизведения видео')
  const width = await prepare(560)
  const frames = []
  const clip = await page.locator('[data-timeline-panel]').boundingBox()
  const capture = async label => {
    const png = await page.screenshot({ clip, scale: 'css', caret: 'initial' })
    frames.push({ png: png.toString('base64'), label })
  }
  await capture('До старта')
  await scroll.evaluate(el => {
    const line = el.querySelector('[data-playhead]')
    window.samples = []
    const sample = () => {
      const s = window.__editor.getState()
      if (s.playing) {
        const x = line.getBoundingClientRect().left + 1 - el.getBoundingClientRect().left - s.labelWidth
        window.samples.push({ left: el.scrollLeft, x, time: s.time })
      }
      if (!window.samples.length || s.playing) requestAnimationFrame(sample)
    }
    sample()
  })
  await play.click()
  await page.waitForFunction(() => window.samples.some(s => s.left > 0))
  for (let i = 1; i <= 4; i++) await capture('Прокрутка ' + i)
  await page.waitForFunction(() => window.samples.at(-1).time - window.samples[0].time > .88)
  await play.click()
  await capture('Пауза')
  await writeStrip(page, path.join(OUT, 'v3-play-scroll-strip.png'), frames, { cols: 2, width: 660 })
  await h.shot('v3-play-scroll-panel')
  const samples = await ev(() => window.samples)
  const positions = [...new Set(samples.map(s => s.left))]
  const end = positions.at(-1)
  const maxStep = Math.max(...positions.slice(1).map((x, i) => x - positions[i]))
  ok(positions.length >= 6 && positions.every((x, i) => !i || x > positions[i - 1]) && maxStep < end * .5,
    `плавный ход вправо, отсчётов ${positions.length}, наибольший шаг ${maxStep} из ${end} px`)
  ok(end > width * .7 && end < width * .95 && samples.every(s => s.x >= 0 && s.x <= width),
    `плейхед в пределах дорожек, смещение на ${Math.round(end / width * 100)}% окна`)
  const at = samples.findIndex(s => s.left > 0)
  const first = samples[at - 1].time
  const error = Math.max(...samples.slice(at).map(s => {
    const t = Math.min(1, (s.time - first) / .42)
    return Math.abs(s.left - end * t * t * (3 - 2 * t))
  }))
  ok(error < 2, `разгон и торможение по времени просмотра, отклонение от кривой ${error.toFixed(2)} px`)

  section('Пауза во время прокрутки')
  await prepare(940)
  await play.click()
  await page.waitForFunction(() => document.querySelector('[data-timeline-scroll]').scrollLeft > 10)
  await play.click()
  const paused = await left()
  await h.wait(550)
  ok(paused > 0 && paused < width * .8 && await left() === paused, `пауза останавливает движение на ${paused} px`)

  section('При максимальном увеличении дорожки идут с постоянной скоростью')
  await prepare(1440)
  await play.click()
  await page.waitForFunction(w => document.querySelector('[data-timeline-scroll]').scrollLeft > .3 * w, width)
  const head = await scroll.evaluate(async el => {
    const line = el.querySelector('[data-playhead]')
    const positions = []
    const start = window.__editor.getState().time
    do {
      await new Promise(requestAnimationFrame)
      positions.push(line.getBoundingClientRect().left)
    } while (window.__editor.getState().playing && window.__editor.getState().time < start + .7)
    return positions
  })
  await play.click()
  const range = Math.max(...head) - Math.min(...head)
  ok(head.length > 6 && range <= 1 && await left() > width, `при ходе больше чем на окно положение плейхеда меняется всего на ${range.toFixed(2)} px`)
}, { viewport: { width: 1360, height: 900 } })
