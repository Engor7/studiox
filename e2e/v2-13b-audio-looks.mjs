// Этап 13b: концовка и вступление, новые звуковые эффекты, пресеты карточек и «Готовые звуки». Числа — по буферу
// сведения экспорта (mixAudio — тот же код, что и в файле) на настоящих wav через импорт; интерфейс — мышью.
import fs from 'node:fs'
import path from 'node:path'
import { finish, FIX, importFile, ok, open, section } from './lib.mjs'

const RATE = 48000
/** 16 бит PCM: fn(t, канал) в −1..1 */
function wav(file, channels, seconds, fn) {
  const n = Math.round(seconds * RATE), bytes = Buffer.alloc(44 + n * channels * 2)
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + n * channels * 2, 4); bytes.write('WAVE', 8); bytes.write('fmt ', 12)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(channels, 22); bytes.writeUInt32LE(RATE, 24)
  bytes.writeUInt32LE(RATE * channels * 2, 28); bytes.writeUInt16LE(channels * 2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(n * channels * 2, 40)
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, fn(i / RATE, c, i))) * 32767), 44 + (i * channels + c) * 2)
  fs.writeFileSync(file, bytes)
}
const sine = (f, a) => (t) => a * Math.sin(2 * Math.PI * f * t)
const files = {
  a440: [2, 4, sine(440, 0.5)],
  k1000: [2, 4, sine(1000, 0.5)],
  lr: [2, 3, (t, c) => (c ? sine(500, 0.4)(t) : sine(300, 0.4)(t))],
  dual: [2, 4, (t) => sine(200, 0.3)(t) + sine(5000, 0.3)(t)],
  click: [1, 2, (t, c, i) => (i === 24000 ? 0.9 : 0)],
}
for (const [name, [ch, sec, fn]] of Object.entries(files)) wav(path.join(FIX, `13b-${name}.wav`), ch, sec, fn)

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const dB = (r) => 20 * Math.log10(r)

for (const [i, key] of Object.keys(files).entries()) await importFile(page, path.join(FIX, `13b-${key}.wav`), i + 1)
const ids = await ev((names) => {
  const s = window.__editor.getState()
  return Object.fromEntries(names.map((n) => [n, s.clips.find((c) => s.assets[c.assetId]?.name === `13b-${n}.wav`).id]))
}, Object.keys(files))

const installHelpers = () => ev(() => {
  const S = window.__editor
  const up = (id, p) => S.getState().updateClip(id, p)
  const idx = (t) => Math.round(t * 48000)
  window.__t = {
    /** Слышен только этот слой: начало 0, длина d, всё звуковое по умолчанию */
    only(id, d) {
      const st = S.getState()
      S.setState({ clips: st.clips.map((c) => (c.kind === 'audio' || c.kind === 'video') ? { ...c, muted: c.id !== id, ...(c.id === id ? { start: 0, srcIn: 0, duration: d, fadeIn: 0, fadeOut: 0, effects: [], fxOn: true, props: { ...c.props, volume: { v: 1, keys: [] }, pan: { v: 0, keys: [] } } } : {}) } : c) })
    },
    up,
    fx(id, type, values) { return window.__effects.addEffect(id, type, values) },
    async mix(dur, offset = 0) {
      const s = S.getState()
      const b = await window.__exporter.mixAudio(s.clips, s.assets, dur, s.project.fps, offset, () => false)
      window.__buf = b ? [b.getChannelData(0), b.getChannelData(1)] : null
      return b?.sampleRate ?? 0
    },
    save(name) { (window.__saved ??= {})[name] = window.__buf.map((x) => x.slice()) },
    /** Наибольшая разница с сохранённым буфером на [a, b) секунд; shift — сохранённый начат на столько раньше */
    diff(name, a = 0, b = Infinity, shift = 0) {
      const s = window.__saved[name], o = window.__buf, k = idx(shift)
      let m = 0
      for (let c = 0; c < 2; c++) for (let i = idx(a); i < Math.min(o[c].length, idx(b), s[c].length - k); i++) m = Math.max(m, Math.abs(s[c][i + k] - o[c][i]))
      return m
    },
    rms(ch, a, b) { const d = window.__buf[ch], i0 = idx(a), i1 = idx(b); let s = 0; for (let i = i0; i < i1; i++) s += d[i] * d[i]; return Math.sqrt(s / (i1 - i0)) },
    at(ch, t) { return window.__buf[ch][idx(t)] },
    savedAt(name, ch, t) { return window.__saved[name][ch][idx(t)] },
    /** Амплитуда частоты f на отрезке; name — в сохранённом буфере; hann — окно Ханна: меньше утечки соседних частот */
    tone(ch, a, b, f, name, hann) {
      const d = name ? window.__saved[name][ch] : window.__buf[ch], i0 = idx(a), n = idx(b) - i0
      let re = 0, im = 0, sum = 0
      for (let i = 0; i < n; i++) {
        const k = hann ? 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)) : 1, w = 2 * Math.PI * f * (i0 + i) / 48000
        re += k * d[i0 + i] * Math.cos(w)
        im += k * d[i0 + i] * Math.sin(w)
        sum += k
      }
      return 2 * Math.hypot(re, im) / sum
    },
    /** Частота по переходам через ноль вверх, с долей сэмпла */
    freq(ch, a, b) {
      const d = window.__buf[ch], cross = []
      for (let i = idx(a); i < idx(b); i++) if (d[i] <= 0 && d[i + 1] > 0) cross.push(i + d[i] / (d[i] - d[i + 1]))
      return (cross.length - 1) / ((cross[cross.length - 1] - cross[0]) / 48000)
    },
    /** Наибольшая разница с формулой f(T, сохранённый сэмпл) на [a, b) */
    formula(name, ch, a, b, f) {
      const s = window.__saved[name][ch], o = window.__buf[ch]
      let m = 0
      for (let i = idx(a); i < idx(b); i++) m = Math.max(m, Math.abs(o[i] - f(i / 48000, s[i])))
      return m
    },
  }
})
await installHelpers()

// Помощник: слой только с одним эффектом, сведение и разница с тем же слоем без эффекта
async function render(id, d, dur, type, values, offset = 0) {
  return ev(async ([id, d, dur, type, values, offset]) => {
    window.__t.only(id, d)
    const eid = type ? window.__t.fx(id, type, values) : null
    await window.__t.mix(dur, offset)
    return eid
  }, [id, d, dur, type, values, offset])
}

section('Концовка «Тает в реверб»: до начала до бита, громкость исходного по кривой, хвост после клипа')
await render(ids.k1000, 3, 7)
await ev(() => window.__t.save('k'))
await render(ids.k1000, 3, 7, 'a-outro', { style: 0, length: 2, tail: 3 })
ok(await ev(() => window.__t.diff('k', 0, 0.9995)) === 0, 'до начала концовки (последние 2 с клипа 3 с) буфер как без неё до бита')
ok(await ev(() => window.__t.diff('k', 1.01, 3)) > 0.01, 'в последние 2 с звук меняется')
const tailK = await ev(() => window.__sound.chainTail(window.__editor.getState().clips.find((c) => c.kind === 'audio' && !c.muted)))
ok(Math.abs(tailK - (0.004 + 0.04 * 0.8 + 0.01 + 0.07 * 0.8 + 3)) < 1e-12, `хвост цепочки ${tailK.toFixed(3)} с = отражения зала 0,8 + «Хвост» 3 с: воспроизведение не обрежет его раньше экспорта`)
const tail3 = await ev(() => [window.__t.rms(0, 3.05, 3.25), window.__t.rms(0, 3.3, 3.5), window.__t.rms(0, 4.3, 4.5)])
ok(tail3[0] > 0.03, `после конца клипа звучит хвост: RMS ${tail3[0].toFixed(4)} в первые 0,2 с`)
await render(ids.k1000, 3, 9, 'a-outro', { style: 0, length: 2, tail: 6 })
const tail6 = await ev(() => [window.__t.rms(0, 3.3, 3.5), window.__t.rms(0, 4.3, 4.5)])
const rate3 = dB(tail3[2] / tail3[1]), rate6 = dB(tail6[1] / tail6[0])
ok(Math.abs(rate3 / rate6 - 2) < 0.3, `хвост 3 с затухает вдвое быстрее хвоста 6 с: ${rate3.toFixed(1)} и ${rate6.toFixed(1)} дБ/с, отношение ${(rate3 / rate6).toFixed(2)} (±0,3: шум импульса по хэшу)`)

// Щелчок в 0,5 с: исходный звук в этом сэмпле — только сухая часть, отражения приходят позже (задержка зала 36 мс)
await render(ids.click, 1, 1.2)
await ev(() => window.__t.save('click'))
const ref = await ev(() => window.__t.savedAt('click', 0, 0.5))
const dryAt = async (d, style) => {
  await render(ids.click, d, 1.2, 'a-outro', { style, length: 2, tail: 3, step: 375 })
  return ev(() => window.__t.at(0, 0.5))
}
const d50 = await dryAt(1, 0) / ref, d75 = await dryAt(0.5 / 0.75, 0) / ref, e50 = await dryAt(1, 1) / ref
ok(Math.abs(d50 - Math.cos(Math.PI / 4)) < 1e-4 && Math.abs(d75 - Math.cos(3 * Math.PI / 8)) < 1e-4,
  `кусок короче «Длины» — концовка на весь кусок: исходный звук на середине ×${d50.toFixed(5)} (cos 45° = 0,70711), на 3/4 ×${d75.toFixed(5)} (cos 67,5° = 0,38268); допуск 1e−4 — выборка огибающей 1/240 с`)
ok(Math.abs(e50 - Math.cos(Math.PI / 4)) < 1e-4, `«Уходит в эхо» — та же кривая исходного: ×${e50.toFixed(5)}`)

section('Концовка «Уходит в эхо»: повторы по очереди слева и справа, затухают за «Хвост»')
await render(ids.k1000, 3, 8, 'a-outro', { style: 1, length: 1.5, tail: 4, step: 375 })
const fb = Math.min(0.9, Math.pow(0.001, 0.375 / 4))
const H = (1 / Math.sqrt(1 + (250 / 1000) ** 4)) * (1 / Math.sqrt(1 + (1000 / 4000) ** 4))
const slots = await ev(() => [window.__t.rms(0, 3.01, 3.365), window.__t.rms(1, 3.385, 3.74), window.__t.rms(0, 3.76, 4.115)])
ok(Math.abs(slots[1] / slots[0] - fb * H) < 0.005 && Math.abs(slots[2] / slots[1] - fb * H) < 0.005,
  `каждый следующий повтор на другой стороне ×${(slots[1] / slots[0]).toFixed(4)} и ×${(slots[2] / slots[1]).toFixed(4)} = отклик ${fb.toFixed(4)} (−60 дБ за 4 с) × фильтры 250 Гц…4 кГц на 1 кГц ${H.toFixed(4)}; ±0,005 — края окон`)
const echoEnd = await ev(() => [window.__t.rms(0, 7.5, 8), window.__t.rms(1, 7.5, 8)])
ok(Math.max(...echoEnd) < slots[0] * 0.002, `через «Хвост» после конца клипа повторы затихли: RMS ${Math.max(...echoEnd).toExponential(1)}`)

section('Концовка «Остановка плёнки»: звук опускается вместе со скоростью')
await render(ids.a440, 3, 3.5)
await ev(() => window.__t.save('a'))
await render(ids.a440, 3, 3.5, 'a-outro', { style: 3, length: 1.2 })
ok(await ev(() => window.__t.diff('a', 0, 1.7995)) === 0, 'до остановки (последние 1,2 с) буфер до бита как без неё: скорость 1 читает тот же сэмпл')
const f25 = await ev(() => window.__t.freq(0, 2.09, 2.11)), f50 = await ev(() => window.__t.freq(0, 2.39, 2.41))
ok(Math.abs(f25 / 330 - 1) < 0.015 && Math.abs(f50 / 220 - 1) < 0.015, `на четверти частота ${f25.toFixed(1)} Гц (440 × 0,75 = 330), на половине ${f50.toFixed(1)} Гц (220); ±1,5% — частота меняется внутри окна 20 мс`)
const tapeAmp = await ev(() => window.__t.rms(0, 2.38, 2.42))
ok(Math.abs(tapeAmp / (0.5 / Math.SQRT2) - 1) < 0.01, `громкость до последних 30% не меняется: RMS ${tapeAmp.toFixed(4)} ≈ 0,35355`)
ok(await ev(() => window.__t.rms(0, 3.0, 3.5)) === 0, 'после конца клипа — тишина, без гула остановленной плёнки')

section('Концовка «Глохнет» и «Улетает вдаль»')
await render(ids.dual, 4, 4.5)
await ev(() => window.__t.save('dual'))
await render(ids.dual, 4, 4.5, 'a-outro', { style: 4, length: 2 })
ok(await ev(() => window.__t.diff('dual', 0, 1.9995)) === 0, '«Глохнет»: до начала буфер до бита (lowpass на Найквисте — ровно единичная передача)')
const m30 = await ev(() => window.__t.tone(0, 2.59, 2.61, 200)), m80 = await ev(() => [window.__t.tone(0, 3.59, 3.61, 200), window.__t.tone(0, 3.59, 3.61, 5000)])
const fc80 = 20000 * Math.pow(160 / 20000, 0.8), g80 = Math.cos(0.6 * Math.PI / 2) / Math.sqrt(1 + (200 / fc80) ** 4)
ok(Math.abs(m30 / 0.3 - 1) < 0.01, `на 30% бас на месте: 200 Гц ${m30.toFixed(4)} (срез ${Math.round(20000 * Math.pow(160 / 20000, 0.3))} Гц)`)
ok(Math.abs(m80[0] / 0.3 / g80 - 1) < 0.02 && m80[1] < 0.3 * 0.01, `на 80% срез ${fc80.toFixed(0)} Гц и громкость cos 54°: 200 Гц ×${(m80[0] / 0.3).toFixed(4)} (${g80.toFixed(4)} ±2%: срез меняется за окно), 5 кГц ${dB(m80[1] / 0.3).toFixed(1)} дБ`)
await render(ids.dual, 4, 7.5, 'a-outro', { style: 0, length: 2, tail: 3 })
await ev(() => window.__t.save('dualRev'))
await render(ids.dual, 4, 7.5, 'a-outro', { style: 2, length: 2, tail: 3 })
ok(await ev(() => window.__t.diff('dual', 0, 1.9995)) === 0, '«Улетает вдаль»: до начала до бита')
// После клипа хвост «Вдаль» — тот же зал, что у «Тает в реверб», ×0,8 и через срез 700 Гц: глохнут и отражения
const farTail = await ev(() => [200, 5000].map((f) => window.__t.tone(0, 4.2, 4.6, f, null, true) / window.__t.tone(0, 4.2, 4.6, f, 'dualRev', true)))
const lp700 = (f) => 1 / Math.sqrt(1 + (Math.tan(Math.PI * f / 48000) / Math.tan(Math.PI * 700 / 48000)) ** 4)
ok(Math.abs(farTail[0] / (0.8 * lp700(200)) - 1) < 0.01 && Math.abs(farTail[1] / (0.8 * lp700(5000)) - 1) < 0.01,
  `хвост после клипа глухой: к хвосту «Тает в реверб» 200 Гц ×${farTail[0].toFixed(4)} (0,8 × ${lp700(200).toFixed(4)}), 5 кГц ×${farTail[1].toFixed(4)} (0,8 × ${lp700(5000).toFixed(4)}); ±1%, окно Ханна 0,4 с`)

section('Вступление: после него звук как был до бита')
await render(ids.dual, 4, 4, 'a-intro', { style: 0, length: 1 })
ok(await ev(() => window.__t.diff('dual', 1.0005, 4)) === 0, '«Из-за стены»: после первой секунды буфер до бита как без эффекта')
const wall = await ev(() => [window.__t.tone(0, 0.24, 0.26, 5000), window.__t.tone(0, 0.24, 0.26, 200)])
ok(wall[0] < 0.3 * 0.03 && wall[1] > 0.3 * 0.9, `в начале глухо: 5 кГц ${dB(wall[0] / 0.3).toFixed(1)} дБ, 200 Гц ${dB(wall[1] / 0.3).toFixed(2)} дБ`)
await render(ids.dual, 4, 4, 'a-intro', { style: 2, length: 1 })
ok(await ev(() => window.__t.diff('dual', 1.0005, 4)) === 0, '«Из телефона»: после первой секунды до бита (highpass в 0 Гц и lowpass на Найквисте)')
const phone = await ev(() => [window.__t.tone(0, 0.02, 0.04, 200), window.__t.tone(0, 0.02, 0.04, 5000)])
ok(phone[0] < 0.3 * 0.25 && phone[1] < 0.3 * 0.5, `в начале узко, как динамик: 200 Гц ${dB(phone[0] / 0.3).toFixed(1)} дБ, 5 кГц ${dB(phone[1] / 0.3).toFixed(1)} дБ`)
await render(ids.dual, 4, 4, 'a-intro', { style: 1, length: 1, tail: 1 })
const farEnd = 1 + 0.004 + 0.04 * 0.8 + 0.01 + 0.07 * 0.8 + 1 + 0.01
ok(await ev((t) => window.__t.diff('dual', t, 4), farEnd) === 0, `«Издалека»: после вступления, длины импульса зала и закрытия возврата (${farEnd.toFixed(3)} с) до бита`)
const farTailIn = await ev(() => window.__t.diff('dual', 1.5, 2.0))
ok(farTailIn > 1e-3, `до конца импульса хвост вступления ещё звучит: разница ${farTailIn.toFixed(4)}`)
const farIn = await ev(() => [window.__t.rms(0, 0.1, 0.2), window.__t.rms(0, 1.5, 1.6)])
ok(farIn[0] < farIn[1] * 0.6, `в начале тише и дальше: RMS ${farIn[0].toFixed(4)} против ${farIn[1].toFixed(4)} после`)

section('Фильтр одной ручкой')
await render(ids.dual, 2, 2)
await ev(() => window.__t.save('dual2'))
await render(ids.dual, 2, 2, 'a-filter', { cut: 0, res: 0.6 })
ok(await ev(() => window.__t.diff('dual2')) === 0, 'ручка посередине — до бита как без фильтра (при любом резонансе)')
await render(ids.dual, 2, 2, 'a-filter', { cut: 0.005, res: 0 })
ok(await ev(() => window.__t.diff('dual2')) > 0, 'на +0,5% звук уже другой: короткого пути «ничего не делать» нет')
const bw = (f, fc, high) => { const r = Math.tan(Math.PI * fc / 48000) / Math.tan(Math.PI * f / 48000); return 1 / Math.sqrt(1 + (high ? r : 1 / r) ** 4) }
await render(ids.dual, 2, 2, 'a-filter', { cut: -1, res: 0 })
const lp = await ev(() => window.__t.tone(0, 0.5, 1.5, 200))
ok(Math.abs(lp / 0.3 / bw(200, 120, false) - 1) < 0.005, `−100%: срез 120 Гц, 200 Гц ×${(lp / 0.3).toFixed(4)} = Баттерворт ${bw(200, 120, false).toFixed(4)}`)
await render(ids.dual, 2, 2, 'a-filter', { cut: 1, res: 0 })
const hp = await ev(() => [window.__t.tone(0, 0.5, 1.5, 5000), window.__t.tone(0, 0.5, 1.5, 200)])
ok(Math.abs(hp[0] / 0.3 / bw(5000, 6000, true) - 1) < 0.005 && hp[1] < 0.3 * 0.001, `+100%: срез 6 кГц, 5 кГц ×${(hp[0] / 0.3).toFixed(4)} = Баттерворт ${bw(5000, 6000, true).toFixed(4)}, 200 Гц ${dB(hp[1] / 0.3).toFixed(0)} дБ`)

section('Перегруз')
await render(ids.a440, 2, 2)
await ev(() => window.__t.save('a2'))
await render(ids.a440, 2, 2, 'a-drive', { drive: 0.5, mix: 0 })
ok(await ev(() => window.__t.diff('a2')) === 0, 'смесь 0 — до бита как без перегруза')
await render(ids.a440, 2, 2, 'a-drive', { drive: 0, tone: 1, mix: 0.5 })
let a1 = 0
for (let i = 0; i < 100000; i++) { const th = 2 * Math.PI * i / 100000; a1 += Math.tanh(0.5 * Math.sin(th)) * Math.sin(th) * 2 / 100000 }
const want = Math.SQRT1_2 * (0.5 + a1), got = await ev(() => window.__t.tone(0, 0.5, 1.5, 440))
ok(Math.abs(got / want - 1) < 0.005, `смесь 50%: исходный и перегруз совпадают по времени — 440 Гц ${got.toFixed(4)} = cos45°·(0,5 + ${a1.toFixed(4)}) = ${want.toFixed(4)}; без задержки исходного на 192 сэмпла было бы ${(Math.hypot(Math.SQRT1_2 * 0.5 + Math.SQRT1_2 * a1 * Math.cos(2 * Math.PI * 440 * 192 / 48000), Math.SQRT1_2 * a1 * Math.sin(2 * Math.PI * 440 * 192 / 48000))).toFixed(4)}`)
const loud = []
for (const d of [0, 0.5, 1]) {
  await render(ids.dual, 2, 2, 'a-drive', { drive: d, tone: 1, mix: 1 })
  loud.push(dB(await ev(() => window.__t.rms(0, 0.5, 1.5)) / 0.3))
}
ok(loud.every((v) => v < 3), `сильнее перегруз — не громче: ${loud.map((v) => v.toFixed(1)).join(' / ')} дБ к исходному при силе 0 / 50 / 100%`)

section('Ширина')
await render(ids.lr, 2, 2)
await ev(() => window.__t.save('lr'))
await render(ids.lr, 2, 2, 'a-width', { width: 1 })
ok(await ev(() => window.__t.diff('lr')) === 0, '100% — до бита как было')
await render(ids.lr, 2, 2, 'a-width', { width: 0 })
const mono = await ev(() => { let m = 0; for (let i = 0; i < 96000; i++) m = Math.max(m, Math.abs(window.__buf[0][i] - window.__buf[1][i])); return [m, window.__t.tone(0, 0.5, 1.5, 300)] })
ok(mono[0] === 0 && Math.abs(mono[1] - 0.2) < 1e-4, `0% — моно: каналы равны до бита, 300 Гц слева ${mono[1].toFixed(5)} = 0,4/2`)
await render(ids.lr, 2, 2, 'a-width', { width: 2 })
const wide = await ev(() => [window.__t.tone(0, 0.5, 1.5, 300), window.__t.tone(0, 0.5, 1.5, 500), window.__t.tone(1, 0.5, 1.5, 500), window.__t.tone(1, 0.5, 1.5, 300)])
ok(Math.abs(wide[0] - 0.6) < 1e-4 && Math.abs(wide[1] - 0.2) < 1e-4 && Math.abs(wide[2] - 0.6) < 1e-4 && Math.abs(wide[3] - 0.2) < 1e-4, `200%: слева 300 Гц ${wide[0].toFixed(5)} (1,5×0,4) и −0,5× правого ${wide[1].toFixed(5)}, справа зеркально`)

section('8D: круг вокруг головы, угол от начала клипа')
await render(ids.k1000, 4, 4, 'a-8d', { period: 4 })
const side = await ev(() => [0.05, 1, 2, 3].map((t) => [window.__t.rms(0, t - 0.04, t + 0.04), window.__t.rms(1, t - 0.04, t + 0.04)]))
const lr = side.map(([l, r]) => dB(r / l))
ok(Math.abs(lr[0]) < 0.5 && lr[1] > 4 && Math.abs(lr[2]) < 1.5 && lr[3] < -4, `спереди ровно (${lr[0].toFixed(2)} дБ), через 1 с справа (${lr[1].toFixed(1)}), через 2 с сзади (${lr[2].toFixed(2)}), через 3 с слева (${lr[3].toFixed(1)})`)
const balance = () => ev(() => Array.from({ length: 25 }, (_, i) => { const a = 1.2 + i * 0.1; return 20 * Math.log10(window.__t.rms(1, a, a + 0.1) / window.__t.rms(0, a, a + 0.1)) }))
const full8 = await balance()
await ev(() => window.__t.mix(4, 0))
await ev(() => { window.__buf = window.__buf.map((d) => { const o = new Float32Array(d.length); o.set(d.subarray(48000), 0); return o }) })
await ev(() => window.__t.mix(3, 1))
const mid8 = await ev(() => Array.from({ length: 25 }, (_, i) => { const a = 0.2 + i * 0.1; return 20 * Math.log10(window.__t.rms(1, a, a + 0.1) / window.__t.rms(0, a, a + 0.1)) }))
const dev8 = Math.max(...full8.map((v, i) => Math.abs(v - mid8[i])))
ok(dev8 < 0.5, `экспорт с 1 с: угол тот же, что в полном, — баланс по 0,1 с расходится на ${dev8.toFixed(3)} дБ (допуск 0,5 дБ: сэмплы не равны — HRTF Chrome переходит между наборами фильтров по своей истории; ошибка угла на 3° дала бы больше 0,5 дБ сбоку)`)

section('Хорус, робот, лоу-фай')
await render(ids.a440, 2, 2, 'a-chorus', { mix: 0 })
ok(await ev(() => window.__t.diff('a2')) === 0, 'хорус со смесью 0 — до бита')
await render(ids.a440, 2, 2, 'a-chorus', { time: 10, depth: 0, feedback: 0, mix: 1 })
const delayErr = await ev(() => window.__t.formula('a2', 0, 0.02, 1.9, (t) => window.__saved.a2[0][Math.round(t * 48000) - 480]))
ok(delayErr < 1e-6, `глубина 0: ровно задержка 10 мс = 480 сэмплов, разница ${delayErr.toExponential(1)}`)
await render(ids.a440, 2, 2, 'a-chorus', { rate: 1.3, time: 12, depth: 0.7, feedback: 0.4, mix: 0.6 })
await ev(() => window.__t.save('ch'))
await ev(() => window.__t.mix(1.5, 0.5))
// Генератор Chrome — таблица волны: синус с ошибкой порядка 1e−5 (замер на 2 с), допуски хоруса и робота — от неё
const oscErr = await ev(async () => {
  const ctx = new OfflineAudioContext(1, 96000, 48000)
  const o = new OscillatorNode(ctx, { frequency: 50 })
  o.setPeriodicWave(new PeriodicWave(ctx, { real: [0, 0], imag: [0, 1], disableNormalization: true }))
  o.connect(ctx.destination)
  o.start()
  const d = (await ctx.startRendering()).getChannelData(0)
  let e = 0
  for (let i = 0; i < 96000; i++) e = Math.max(e, Math.abs(d[i] - Math.sin(2 * Math.PI * 50 * i / 48000)))
  return e
})
const dch = await ev(() => window.__t.diff('ch', 0.4, 1.4, 0.5))
// Ошибка синуса сдвигает задержку на oscErr·0,9·глубина·задержка; сэмпл меняется на это × крутизна волны 2π·440·0,5, в петле отклика ×1/(1−0,4), в двух сведениях ×2
const chTol = 2 * oscErr * 0.9 * 0.7 * 0.012 * 2 * Math.PI * 440 * 0.5 / (1 - 0.4)
ok(dch < chTol, `колебание задержки от начала клипа: экспорт с 0,5 с совпадает с полным, разница ${dch.toExponential(1)} (допуск ${chTol.toExponential(1)} от ошибки синуса генератора; через 0,4 с история отклика затухла до 1e−13; сдвиг фазы на 1° дал бы ~0,1)`)
const robTol = Math.SQRT2 * 0.5 * oscErr * 1.5 + 1e-7
await render(ids.a440, 2, 2, 'a-robot', { freq: 50, mix: 1 })
const rob = await ev(() => window.__t.formula('a2', 0, 0.01, 1.99, (t, x) => Math.SQRT2 * x * Math.sin(2 * Math.PI * 50 * t)))
await ev(() => window.__t.mix(1, 0.7))
const rob2 = await ev(() => window.__t.formula('a2', 0, 0.01, 0.99, (t) => Math.SQRT2 * window.__saved.a2[0][Math.round((t + 0.7) * 48000)] * Math.sin(2 * Math.PI * 50 * (t + 0.7))))
ok(rob < robTol && rob2 < robTol, `робот: √2·x·sin(2π·50·T) по сэмплам, разница ${rob.toExponential(1)}; с середины фаза та же: ${rob2.toExponential(1)} (допуск ${robTol.toExponential(1)} — ошибка синуса генератора Chrome ${oscErr.toExponential(1)} × √2·0,5 × 1,5)`)
await render(ids.a440, 2, 2, 'a-lofi', { bits: 4, rate: 48000, mix: 1 })
ok(await ev(() => window.__t.formula('a2', 0, 0, 2, (t, x) => Math.round(x * 8) / 8)) === 0, '4 бита на каждом сэмпле — ровно round(x·8)/8')
await render(ids.a440, 2, 2, 'a-lofi', { bits: 16, rate: 12000, mix: 1 })
const held = await ev(() => { const d = window.__buf[0]; let bad = 0, steps = 0; for (let i = 1; i < 90000; i++) { if (d[i] !== d[i - 1]) { steps++; if (i % 4 !== 0) bad++ } } return [bad, steps] })
ok(held[0] === 0 && held[1] > 20000, `12 кГц — каждый отсчёт держится 4 сэмпла: смен ${held[1]}, все на границе четвёрок`)

section('Высота голоса')
const tails = await ev((id) => {
  window.__t.only(id, 2)
  window.__t.fx(id, 'a-pitch', { semi: 3 })
  window.__t.fx(id, 'a-8d', {})
  window.__t.fx(id, 'a-drive', {})
  window.__t.fx(id, 'a-chorus', { time: 20, depth: 0.5, feedback: 0.5 })
  return window.__sound.chainTail(window.__editor.getState().clips.find((c) => c.id === id))
}, ids.a440)
const chorusTail = 0.020 * 1.45 * (1 + Math.log(0.001) / Math.log(0.5))
ok(Math.abs(tails - (0.05 + 0.01 + 2 * 192 / 44100 + chorusTail)) < 1e-12, `превью не обрежет задержанный конец: хвост цепочки ${tails.toFixed(4)} с = окно высоты 0,05 + HRTF 0,01 + перегруз 2·192/44100 + хорус ${chorusTail.toFixed(4)} (задержка до 29 мс, отклик 0,5 затухает на 60 дБ за ${(1 + Math.log(0.001) / Math.log(0.5)).toFixed(1)} прохода)`)
await render(ids.a440, 2, 2, 'a-pitch', { semi: 0 })
ok(await ev(() => window.__t.diff('a2')) === 0, '0 полутонов без ключей — до бита')
for (const [semi, f] of [[7, 440 * Math.pow(2, 7 / 12)], [-12, 220]]) {
  await render(ids.a440, 2, 2, 'a-pitch', { semi })
  const [hi, orig] = await ev((f) => [window.__t.tone(0, 0.5, 1.5, f), window.__t.tone(0, 0.5, 1.5, 440)], f)
  ok(hi > orig * 10 && hi > 0.25, `${semi > 0 ? '+' : ''}${semi}: звучит ${f.toFixed(1)} Гц (${hi.toFixed(3)}), исходные 440 Гц в ${(hi / orig).toFixed(0)} раз тише`)
}

section('Готовые звуки: окно, один выбор в разделе, порядок, одна отмена')
await ev((id) => { window.__t.only(id, 3); window.__editor.getState().select(id) }, ids.k1000)
await wait(250)
const looksBtn = page.locator('[data-sound-looks]')
await looksBtn.scrollIntoViewIfNeeded()
await looksBtn.click()
await page.waitForSelector('[data-sound-looks-panel]')
const groups = await page.locator('[data-sound-look-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-sound-look-group')))
ok(groups.join(',') === 'Концовка,Вступление,Пространство,Характер,Голос,Сила', `разделы окна: ${groups.join(', ')}`)
const audioFx = () => ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.filter((e) => e.type.startsWith('a-')).map((e) => `${e.type}:${e.look ?? ''}`), ids.k1000)
await page.click('[data-sound-look="outro-reverb"]')
await wait()
ok((await audioFx()).join() === 'a-outro:outro-reverb', 'клик «Тает в реверб» — карточка «Концовка» с пометкой набора')
ok(await page.locator('[data-sound-look="outro-reverb"]').getAttribute('aria-pressed') === 'true', 'выбранный набор подсвечен')
await page.click('[data-sound-look="outro-echo"]')
await wait()
const style = await ev((id) => { const c = window.__editor.getState().clips.find((x) => x.id === id); const e = c.effects[0]; return c.props[`fx:a-outro:${e.id}.style`].v }, ids.k1000)
ok((await audioFx()).join() === 'a-outro:outro-echo' && style === 1, '«Уходит в эхо» заменяет прежнюю концовку, а не добавляет вторую')
await page.click('[data-sound-look="hall"]')
await wait()
ok((await audioFx()).join() === 'a-reverb:hall,a-outro:outro-echo', '«Зал» из другого раздела встаёт перед концовкой: концовка ведёт весь звук, с отражениями')
await page.click('[data-sound-look="hall"]')
await wait()
ok((await audioFx()).join() === 'a-outro:outro-echo', 'повторный клик по «Залу» снимает его')
await page.click('[data-sound-look="space"]')
await wait()
ok((await audioFx()).join() === 'a-chorus:space,a-reverb:space,a-width:space,a-outro:outro-echo', `«Космос» — три карточки по порядку набора: ${(await audioFx()).join(' → ')}`)
await shot('v2-13b-looks')
await page.keyboard.press('Escape')
await wait()
ok(!(await page.locator('[data-sound-looks-panel]').count()), 'Esc закрывает окно')
const undo = () => ev(() => window.__history.undo())
await undo()
ok((await audioFx()).join() === 'a-outro:outro-echo', 'одна отмена убирает весь набор «Космос»')
await undo()
await undo()
await undo()
ok((await audioFx()).join() === 'a-outro:outro-reverb', 'ещё три отмены — «Зал» туда и обратно и замена концовки, по шагу на клик')
await ev((ids) => {
  const S = window.__editor
  S.setState({ clips: S.getState().clips.map((c) => (c.id === ids[0] || c.id === ids[1] ? { ...c, muted: false, effects: [] } : c)) })
  S.getState().setSelection(ids)
}, [ids.a440, ids.k1000])
await wait(200)
await page.locator('[data-sound-looks]').click()
await page.click('[data-sound-look="room"]')
await wait()
const both = await ev((ids) => ids.map((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.map((e) => e.look).join()), [ids.a440, ids.k1000])
ok(both.every((l) => l === 'room'), `набор ставится всем выделенным: ${both.join(' / ')}`)
await page.keyboard.press('Escape')

section('Перезагрузка и пресеты карточек')
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__t === false)
await page.waitForFunction(() => window.__editor.getState().clips.length > 0)
await wait(600)
await installHelpers()
const after = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.map((e) => `${e.type}:${e.look}`).join(), ids.k1000)
ok(after === 'a-reverb:room', `после перезагрузки набор на месте: ${after}`)
await ev((id) => { window.__editor.getState().select(id) }, ids.k1000)
await wait(250)
const presetSel = page.locator('[data-fx-preset]').first()
await presetSel.scrollIntoViewIfNeeded()
ok(await presetSel.evaluate((s) => s.options[s.selectedIndex].text) === 'Комната', 'карточка реверба узнаёт свой пресет «Комната»')
await presetSel.selectOption({ label: 'Собор' })
await wait()
const cath = await ev((id) => { const c = window.__editor.getState().clips.find((x) => x.id === id), e = c.effects[0]; return ['size', 'decay', 'mix'].map((k) => c.props[`fx:a-reverb:${e.id}.${k}`].v) }, ids.k1000)
ok(cath.join() === '0.95,6,0.4', `пресет «Собор» ставит размер, затухание и смесь: ${cath.join(' / ')}`)

section('Меню звуковых эффектов по разделам, карточка концовки')
await ev((id) => { window.__t.only(id, 3); window.__editor.getState().select(id) }, ids.k1000)
await wait(250)
const addBtn = page.locator('[data-add-audio-effect]')
await addBtn.scrollIntoViewIfNeeded()
await addBtn.click()
await wait(150)
const menuWords = ['Переходы', 'Пространство', 'Тон', 'Характер', 'Громкость', 'Концовка', '8D вокруг головы', 'Высота голоса']
const seen = []
for (const w of menuWords) if (await page.getByText(w, { exact: true }).count()) seen.push(w)
ok(seen.length === menuWords.length, `меню: разделы и новые эффекты видны — ${seen.join(', ')}`)
await shot('v2-13b-menu')
await page.getByText('Концовка', { exact: true }).last().click()
await wait(200)
const card = page.locator('[data-effect]').first()
const cardText = await card.innerText()
ok(cardText.includes('Вид') && cardText.includes('Длина') && cardText.includes('Хвост') && !cardText.includes('Шаг эха'), 'карточка концовки: Вид, Длина, Хвост; шаг эха спрятан, пока вид не эхо')
await card.locator('select').last().selectOption({ label: 'Уходит в эхо' })
await wait(150)
ok((await card.innerText()).includes('Шаг эха'), 'вид «Уходит в эхо» показывает «Шаг эха»')
await card.screenshot({ path: 'e2e/out/v2-13b-outro-card.png' })

section('При воспроизведении: хвост после клипа, смена вида, генераторы')
// Проект идёт дальше клипа (видео, другой звук): иначе и превью, и экспорт кончаются вместе с ним
await ev(([id, other]) => { window.__t.only(id, 2); window.__t.up(other, { start: 0, duration: 4, muted: true }); window.__t.fx(id, 'a-outro', { style: 0, length: 1, tail: 2 }); window.__editor.getState().select(id) }, [ids.k1000, ids.dual])
await ev(() => window.__playback.seek(1))
await wait(200)
await ev(() => window.__playback.play())
await page.waitForFunction(() => window.__playback.engine?.started && window.__playback.engine.audio.size > 0 && window.__playback.masterNode, null, { timeout: 5000 })
const live = await ev(async (id) => {
  const pb = window.__playback, ctx = pb.masterNode.context, eng = pb.engine
  const stream = eng.audio.get(id)
  // Каждый блок по 128 сэмплов с временем контекста: время таймлайна = t0 + (время контекста − base), как у часов воспроизведения
  const src = `registerProcessor('rec13b', class extends AudioWorkletProcessor { process(i) { if (i[0][0]) this.port.postMessage({ t: currentTime, d: i[0][0].slice() }); return true } })`
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([src], { type: 'application/javascript' })))
  const sp = new AudioWorkletNode(ctx, 'rec13b'), rec = []
  sp.port.onmessage = (e) => rec.push(e.data)
  pb.masterNode.disconnect(ctx.destination)
  pb.masterNode.connect(sp)
  const T = (t) => eng.t0 + (t - eng.base)
  const t0 = performance.now()
  while ((!rec.length || T(rec[rec.length - 1].t) < 2.35) && performance.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 50))
  const same = pb.engine?.audio.get(id) === stream
  pb.masterNode.disconnect(sp)
  pb.masterNode.connect(ctx.destination)
  const rms = (a, b) => {
    let sum = 0, n = 0
    for (const r of rec) for (let i = 0; i < r.d.length; i++) {
      const at = T(r.t + i / ctx.sampleRate)
      if (at >= a && at < b) { sum += r.d[i] * r.d[i]; n++ }
    }
    return n ? Math.sqrt(sum / n) : NaN
  }
  return { same, rate: ctx.sampleRate, from: rec.length ? T(rec[0].t) : NaN, to: rec.length ? T(rec[rec.length - 1].t) : NaN, dur: pb.duration, head: rms(1.1, 1.2), tail: rms(2.15, 2.3) }
}, ids.k1000)
ok(live.head > 0.2 && live.tail > 0.01, `в превью хвост звучит после конца клипа: RMS ${live.tail.toFixed(4)} через 0,15 с после конца (в начале концовки ${live.head.toFixed(3)}; запись по часам контекста с ${live.from.toFixed(2)} по ${live.to.toFixed(2)} с таймлайна, проект ${live.dur} с)`)
await ev(() => window.__playback.pause())
await ev(() => window.__playback.seek(0.2))
await ev(() => window.__playback.play())
await page.waitForFunction(() => window.__playback.engine?.started && window.__playback.engine.audio.size > 0, null, { timeout: 5000 })
const swap = await ev(async (id) => {
  const pb = window.__playback, stream = pb.engine.audio.get(id)
  const c = window.__editor.getState().clips.find((x) => x.id === id), e = c.effects[0]
  window.__t.up(id, { props: { ...c.props, [`fx:a-outro:${e.id}.style`]: { v: 1, keys: [] } } })
  await new Promise((r) => setTimeout(r, 150))
  window.__t.fx(id, 'a-chorus', {})
  window.__t.fx(id, 'a-8d', {})
  window.__t.fx(id, 'a-pitch', { semi: 3 })
  await new Promise((r) => setTimeout(r, 300))
  return pb.engine?.audio.get(id) === stream
}, ids.k1000)
await ev(() => window.__playback.pause())
ok(swap, 'смена вида концовки и новые хорус, 8D, высота при воспроизведении — поток тот же')

section('Снимки')
await ev((id) => { window.__t.only(id, 3); window.__editor.getState().select(id) }, ids.k1000)
await ev((id) => { for (const l of ['outro-reverb', 'cathedral', 'underwater']) window.__sound.applySelectedSoundLook(id, l) }, ids.k1000)
await wait(300)
await shot('v2-13b-panel')
ok(errors.length === 0, `нет ошибок в консоли${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`)
await app.close()
finish()
