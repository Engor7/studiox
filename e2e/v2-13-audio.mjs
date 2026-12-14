// Этап 13: панель звука и звуковые эффекты. Числа — по буферу сведения экспорта (mixAudio — тот же код, что и в файле),
// на настоящих wav через импорт: панорама, появление и затухание, эквалайзер, компрессор, лимитер, реверб, эхо,
// «Выровнять» по BS.1770, выключенный эффект, живая правка при воспроизведении, разрез, копия, отделение звука,
// перезагрузка, меню, ручки на клипе и снимки панели.
import fs from 'node:fs'
import path from 'node:path'
import { finish, FIX, fixtures, importFile, ok, open, section } from './lib.mjs'

const RATE = 48000
/** 16 бит PCM: fn(t, канал) в −1..1 */
function wav(file, channels, seconds, fn) {
  const n = Math.round(seconds * RATE), bytes = Buffer.alloc(44 + n * channels * 2)
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + n * channels * 2, 4); bytes.write('WAVE', 8); bytes.write('fmt ', 12)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(channels, 22); bytes.writeUInt32LE(RATE, 24)
  bytes.writeUInt32LE(RATE * channels * 2, 28); bytes.writeUInt16LE(channels * 2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(n * channels * 2, 40)
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, fn(i / RATE, c))) * 32767), 44 + (i * channels + c) * 2)
  fs.writeFileSync(file, bytes)
}
const sine = (f, a) => (t) => a * Math.sin(2 * Math.PI * f * t)
/** Отрезок с мягкими краями 5 мс: щелчок края не мешает измерять */
const burst = (f, a, len) => (t) => t >= len ? 0 : a * Math.sin(2 * Math.PI * f * t) * Math.min(1, t / 0.005, (len - t) / 0.005)
const files = {
  tone: [path.join(FIX, '13-tone.wav'), 2, 2, sine(1000, 0.5)],
  mix: [path.join(FIX, '13-mix.wav'), 2, 2, (t) => sine(60, 0.3)(t) + sine(2000, 0.3)(t)],
  burst: [path.join(FIX, '13-burst.wav'), 1, 2, burst(300, 0.6, 0.2)],
  // Белый шум по хэшу: 0,2 с, дальше тишина
  noise: [path.join(FIX, '13-noise.wav'), 1, 2, (t) => (t < 0.2 ? 0.5 * (((Math.sin(t * RATE * 12.9898) * 43758.5453) % 1) * 2 - (Math.sin(t * RATE * 12.9898) < 0 ? -1 : 1)) : 0)],
  clicks: [path.join(FIX, '13-clicks.wav'), 1, 2, (t) => (Math.round(t * RATE) % 4800 === 0 ? 0.95 : 0)],
}
for (const [file, ch, sec, fn] of Object.values(files)) wav(file, ch, sec, (t) => fn(t))

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const fxp = (type, id, key) => `fx:${type}:${id}.${key}`
const dB = (r) => 20 * Math.log10(r)

for (const [i, key] of Object.keys(files).entries()) await importFile(page, files[key][0], i + 1)
const ids = await ev((names) => {
  const s = window.__editor.getState()
  return Object.fromEntries(names.map((n) => [n, s.clips.find((c) => s.assets[c.assetId]?.name === `13-${n}.wav`).id]))
}, Object.keys(files))

// Помощники в странице: сведение, выбор одного слоя, числа по буферу
const installHelpers = () => ev(() => {
  const S = window.__editor
  const up = (id, p) => S.getState().updateClip(id, p)
  window.__t = {
    /** Слышен только этот слой: начало 0, длина d, всё звуковое по умолчанию */
    only(id, d = 2) {
      const st = S.getState()
      S.setState({ clips: st.clips.map((c) => (c.kind === 'audio' || c.kind === 'video') ? { ...c, muted: c.id !== id, ...(c.id === id ? { start: 0, srcIn: 0, duration: d, fadeIn: 0, fadeOut: 0, effects: [], fxOn: true, props: { ...c.props, volume: { v: 1, keys: [] }, pan: { v: 0, keys: [] } } } : {}) } : c) })
    },
    up,
    prop(id, path, v) {
      const c = S.getState().clips.find((x) => x.id === id)
      up(id, { props: { ...c.props, [path]: { ...c.props[path], v, keys: [] } } })
    },
    async mix(dur = 2) {
      const s = S.getState()
      const b = await window.__exporter.mixAudio(s.clips, s.assets, dur, s.project.fps, 0, () => false)
      window.__buf = b ? [b.getChannelData(0), b.getChannelData(1)] : null
      return b?.sampleRate ?? 0
    },
    save(name) { (window.__saved ??= {})[name] = window.__buf.map((x) => x.slice()) },
    /** Наибольшая разница с сохранённым буфером: 0 — совпадают до бита */
    diff(name) {
      const a = window.__saved[name], b = window.__buf
      let m = a[0].length === b[0].length ? 0 : Infinity
      for (let c = 0; c < 2; c++) for (let i = 0; i < Math.min(a[c].length, b[c].length); i++) m = Math.max(m, Math.abs(a[c][i] - b[c][i]))
      return m
    },
    rms(ch, a, b) { const d = window.__buf[ch], i0 = Math.round(a * 48000), i1 = Math.round(b * 48000); let s = 0; for (let i = i0; i < i1; i++) s += d[i] * d[i]; return Math.sqrt(s / (i1 - i0)) },
    peak(ch, a, b) { const d = window.__buf[ch]; let p = 0; for (let i = Math.round(a * 48000); i < Math.round(b * 48000); i++) p = Math.max(p, Math.abs(d[i])); return p },
    /** Амплитуда частоты f на отрезке: целое число периодов — точно */
    tone(ch, a, b, f) {
      const d = window.__buf[ch], i0 = Math.round(a * 48000), n = Math.round((b - a) * 48000)
      let re = 0, im = 0
      for (let i = 0; i < n; i++) { const w = 2 * Math.PI * f * (i0 + i) / 48000; re += d[i0 + i] * Math.cos(w); im += d[i0 + i] * Math.sin(w) }
      return 2 * Math.hypot(re, im) / n
    },
    /** Усиление, которое получил сэмпл относительно сохранённого: на пике волны около момента t */
    gain(name, ch, t) { return window.__t.gainAt(name, ch, t)[0] },
    /** То же и время самого сэмпла: формулу сравнивать в этот момент, пик стоит не ровно в t */
    gainAt(name, ch, t) {
      const a = window.__saved[name][ch], b = window.__buf[ch], c = Math.round(t * 48000)
      let best = -1, g = NaN, at = t
      for (let i = c - 24; i <= c + 24; i++) if (Math.abs(a[i]) > best) { best = Math.abs(a[i]); g = b[i] / a[i]; at = i / 48000 }
      return [g, at]
    },
  }
})
await installHelpers()

section('Панорама и нейтральное до бита')
await ev((id) => window.__t.only(id), ids.tone)
ok(await ev(() => window.__t.mix()) === RATE, 'сведение экспорта: 48 кГц')
await ev(() => window.__t.save('tone'))
const [rl, rr] = await ev(() => [window.__t.rms(0, 0.1, 1.9), window.__t.rms(1, 0.1, 1.9)])
ok(Math.abs(rl - 0.5 / Math.SQRT2) < 2e-4 && Math.abs(rr - rl) < 1e-9, `исходный тон: RMS ${rl.toFixed(5)} ≈ 0,35355 в обоих каналах`)
await ev((id) => { window.__t.prop(id, 'pan', -1) }, ids.tone)
await ev(() => window.__t.mix())
const panL = await ev(() => ({ r: window.__t.rms(1, 0.1, 1.9), l: window.__t.gain('tone', 0, 1) }))
ok(panL.r < 1e-9 && Math.abs(panL.l - 1) < 1e-6, `панорама −100%: правый канал RMS ${panL.r.toExponential(1)}, левый ровно как был (×${panL.l.toFixed(6)})`)
await ev((id) => { window.__t.prop(id, 'pan', 0.5) }, ids.tone)
await ev(() => window.__t.mix())
const panH = await ev(() => [window.__t.gain('tone', 0, 1), window.__t.gain('tone', 1, 1)])
ok(Math.abs(panH[0] - Math.SQRT1_2) < 1e-5 && Math.abs(panH[1] - 1) < 1e-6, `панорама 50%: левый ×cos(π/4) = ${panH[0].toFixed(5)}, правый ×${panH[1].toFixed(5)}`)
await ev((id) => { window.__t.prop(id, 'pan', 0) }, ids.tone)
await ev(() => window.__t.mix())
ok(await ev(() => window.__t.diff('tone')) === 0, 'панорама 0 — буфер как без неё до бита')
await ev((id) => {
  const c = window.__editor.getState().clips.find((x) => x.id === id)
  const k = (f, v) => ({ id: `k${f}`, f, v, ease: { kind: 'linear' } })
  window.__t.up(id, { props: { ...c.props, pan: { v: 0, keys: [k(c.animIn, -1), k(c.animIn + 60, 1)] } } })
}, ids.tone)
await ev(() => window.__t.mix())
const panK = await ev(() => [0.5, 1, 1.5].map((t) => [window.__t.gain('tone', 0, t), window.__t.gain('tone', 1, t)]))
ok(Math.abs(panK[0][1] - Math.cos(Math.PI / 4)) < 2e-3 && Math.abs(panK[0][0] - 1) < 1e-6 && Math.abs(panK[1][0] - 1) < 2e-3 && Math.abs(panK[1][1] - 1) < 2e-3 && Math.abs(panK[2][0] - Math.cos(Math.PI / 4)) < 2e-3,
  `панорама с ключами −100%→100%: 0,5 с правый ×${panK[0][1].toFixed(4)}, 1 с оба ×${panK[1].map((v) => v.toFixed(4)).join('/')}, 1,5 с левый ×${panK[2][0].toFixed(4)} (по кривой ±0,002: выборка 1/120 с)`)

section('Появление и затухание')
await ev((id) => { window.__t.only(id); window.__t.up(id, { fadeIn: 0.5, fadeOut: 0.4 }) }, ids.tone)
await ev(() => window.__t.mix())
const fades = await ev(() => ({ a: window.__t.gainAt('tone', 0, 0.25), b: window.__t.gainAt('tone', 0, 0.1), m: window.__t.gain('tone', 1, 1), z: window.__t.gainAt('tone', 0, 1.8), first: window.__t.peak(0, 0, 0.004) }))
const fin = (t) => Math.sin(Math.min(1, t / 0.5) * Math.PI / 2), fout = (t) => Math.sin(Math.min(1, (2 - t) / 0.4) * Math.PI / 2)
ok(Math.abs(fades.a[0] - fin(fades.a[1])) < 1e-4 && Math.abs(fades.b[0] - fin(fades.b[1])) < 1e-4, `появление 0,5 с — кривая равной мощности sin(t/0,5·90°): на ${fades.a[1].toFixed(5)} с ×${fades.a[0].toFixed(5)} (${fin(fades.a[1]).toFixed(5)}), на ${fades.b[1].toFixed(5)} с ×${fades.b[0].toFixed(5)} (${fin(fades.b[1]).toFixed(5)}); допуск 1e−4 — изломы выборки 1/240 с`)
ok(Math.abs(fades.m - 1) < 1e-6 && Math.abs(fades.z[0] - fout(fades.z[1])) < 1e-4, `середина без изменений, затухание 0,4 с: на ${fades.z[1].toFixed(5)} с ×${fades.z[0].toFixed(5)} (${fout(fades.z[1]).toFixed(5)})`)
const rising = await ev(() => Array.from({ length: 10 }, (_, i) => window.__t.peak(0, i * 0.05, i * 0.05 + 0.05)))
ok(rising.every((v, i) => i === 0 || v > rising[i - 1]) && fades.first < 0.02, `амплитуда растёт от тишины: ${rising.map((v) => v.toFixed(3)).join(' ')}`)

section('Эквалайзер')
await ev((id) => window.__t.only(id), ids.mix)
await ev(() => window.__t.mix())
await ev(() => window.__t.save('mix'))
const mix0 = await ev(() => [window.__t.tone(0, 0.5, 1.5, 60), window.__t.tone(0, 0.5, 1.5, 2000)])
const eqId = await ev((id) => window.__effects.addEffect(id, 'a-eq'), ids.mix)
await ev(() => window.__t.mix())
ok(await ev(() => window.__t.diff('mix')) === 0, 'эквалайзер по умолчанию — буфер до бита как без него')
await ev(({ id, p }) => window.__t.prop(id, p, 0.01), { id: ids.mix, p: fxp('a-eq', eqId, 'low') })
await ev(() => window.__t.mix())
const tiny = await ev(() => window.__t.diff('mix'))
ok(tiny > 0 && tiny < 2e-3, `низкие +0,01 дБ: буфер уже другой, разница ${tiny.toExponential(2)} — шаг не пропускается`)
await ev(({ id, a, b }) => { window.__t.prop(id, a, 0); window.__t.prop(id, b, 200) }, { id: ids.mix, a: fxp('a-eq', eqId, 'low'), b: fxp('a-eq', eqId, 'lowCut') })
await ev(() => window.__t.mix())
const cut = await ev(() => [window.__t.tone(0, 0.5, 1.5, 60), window.__t.tone(0, 0.5, 1.5, 2000)])
const wantCut = dB(1 / Math.sqrt(1 + (200 / 60) ** 4))
ok(Math.abs(dB(cut[0] / mix0[0]) - wantCut) < 0.2 && Math.abs(dB(cut[1] / mix0[1])) < 0.05, `срез низких 200 Гц: 60 Гц ${dB(cut[0] / mix0[0]).toFixed(2)} дБ (Баттерворт 12 дБ/окт: ${wantCut.toFixed(2)}), 2 кГц ${dB(cut[1] / mix0[1]).toFixed(3)} дБ`)
await ev((id) => window.__t.only(id), ids.tone)
const eq2 = await ev((id) => window.__effects.addEffect(id, 'a-eq', { midFreq: 1000, mid: 6 }), ids.tone)
await ev(() => window.__t.mix())
const midG = await ev(() => window.__t.tone(0, 0.5, 1.5, 1000) / 0.5)
ok(Math.abs(dB(midG) - 6) < 0.02, `средние +6 дБ на 1 кГц: ${dB(midG).toFixed(3)} дБ на центре полосы`)

section('Выключенный эффект и выключатель эффектов слоя')
await ev(({ id, e }) => window.__effects.setEffectEnabled(id, e, false), { id: ids.tone, e: eq2 })
await ev(() => window.__t.mix())
ok(await ev(() => window.__t.diff('tone')) === 0, 'эффект выключен — буфер как без него до бита')
await ev(({ id, e }) => { window.__effects.setEffectEnabled(id, e, true); window.__t.up(id, { fxOn: false }) }, { id: ids.tone, e: eq2 })
await ev(() => window.__t.mix())
ok(await ev(() => window.__t.diff('tone')) === 0, 'выключатель эффектов слоя выключает и звуковые')

section('Компрессор и лимитер')
await ev((id) => window.__t.only(id), ids.tone)
await ev((id) => window.__effects.addEffect(id, 'a-comp', { threshold: -20, ratio: 4, attack: 5, release: 200, makeup: 0 }), ids.tone)
await ev(() => window.__t.mix())
const comp = await ev(() => window.__t.peak(0, 1, 1.9))
const over = dB(0.5) + 20, wantComp = 0.5 * Math.pow(10, (-20 + over / 4 - dB(0.5)) / 20)
ok(Math.abs(dB(comp / wantComp)) < 0.1, `компрессор −20 дБ, 4:1 на тоне −6,02 дБ: пик ${comp.toFixed(5)}, по формуле ${wantComp.toFixed(5)} (${dB(comp / wantComp).toFixed(3)} дБ; допуск 0,1 дБ — спад детектора между пиками волны)`)
await ev((id) => {
  const c = window.__editor.getState().clips.find((x) => x.id === id), e = c.effects[0]
  window.__t.prop(id, `fx:a-comp:${e.id}.makeup`, 6)
}, ids.tone)
await ev(() => window.__t.mix())
const compM = await ev(() => window.__t.peak(0, 1, 1.9))
ok(Math.abs(dB(compM / comp) - 6) < 0.01, `компенсация +6 дБ: ${dB(compM / comp).toFixed(3)} дБ`)
await ev((id) => window.__t.only(id), ids.tone)
await ev((id) => window.__effects.addEffect(id, 'a-limit', { gain: 12, ceiling: -1 }), ids.tone)
await ev(() => window.__t.mix())
const lim = await ev(() => [window.__t.peak(0, 0, 2), window.__t.peak(1, 0, 2), window.__t.peak(0, 1, 1.9)])
const ceiling = Math.pow(10, -1 / 20)
ok(Math.max(lim[0], lim[1]) <= ceiling + 1e-6 && lim[2] > ceiling * 0.999, `лимитер +12 дБ, потолок −1 дБ: пик ${Math.max(lim[0], lim[1]).toFixed(7)} ≤ ${ceiling.toFixed(7)} на всех сэмплах, держится у потолка`)

section('Реверб и эхо')
await ev((id) => window.__t.only(id, 0.5), ids.noise)
await ev(() => window.__t.mix(3))
const dry = await ev(() => [window.__t.rms(0, 0.05, 0.15), window.__t.rms(0, 0.6, 3)])
ok(dry[0] > 0.1 && dry[1] === 0, `без реверба после звука ровно тишина (RMS ${dry[1]})`)
await ev(() => window.__t.save('noise'))
const revId = await ev((id) => window.__effects.addEffect(id, 'a-reverb', { size: 0.5, decay: 2, mix: 0.5 }), ids.noise)
await ev(() => window.__t.mix(3))
const tail = await ev(() => [0.25, 0.6, 1.6, 2.6].map((t) => window.__t.rms(0, t, t + 0.4)))
ok(tail[0] > 0.01 && tail[1] > 0.003, `реверб даёт хвост и после конца клипа (0,5 с): RMS ${tail.map((v) => v.toExponential(2)).join(', ')}`)
const decay = dB(tail[2] / tail[1])
ok(tail[1] > tail[2] && tail[2] > tail[3] && decay < -24 && decay > -40, `хвост затухает: за секунду ${decay.toFixed(1)} дБ (затухание 2 с — 60 дБ, плюс темнеющий фильтр)`)
await ev(() => window.__t.save('reverb'))
await ev(() => window.__t.mix(3))
ok(await ev(() => window.__t.diff('reverb')) === 0, 'реверб детерминирован: второе сведение до бита то же')
const imp = await ev(() => {
  const a = window.__sound.reverbImpulse(48000, 0.5, 2), b = window.__sound.reverbImpulse(48000, 0.5, 2)
  let same = a.length === b.length
  for (let c = 0; c < a.length; c++) for (let i = 0; i < a[c].length; i++) if (a[c][i] !== b[c][i]) same = false
  let e = 0
  for (let i = 0; i < a[0].length; i++) e += a[0][i] ** 2
  return { same, len: a[0].length / 48000, energy: e, lr: a[0][20000] !== a[1][20000] }
})
ok(imp.same && Math.abs(imp.len - (0.004 + 0.02 + 0.01 + 0.035 + 2)) < 0.01 && imp.lr, `импульс по хэшу: одинаковый при каждом вызове, длина ${imp.len.toFixed(3)} с, каналы разные (стерео)`)
await ev(({ id, e }) => window.__effects.setEffectEnabled(id, e, false), { id: ids.noise, e: revId })
await ev(() => window.__t.mix(3))
ok(await ev(() => window.__t.diff('noise')) === 0, 'реверб выключен — до бита без хвоста')
await ev((id) => window.__t.only(id, 1.5), ids.burst)
await ev((id) => window.__effects.addEffect(id, 'a-echo', { time: 300, feedback: 0.5, mix: 1 }), ids.burst)
await ev(() => window.__t.mix(2))
const echo = await ev(() => [window.__t.rms(0, 0.01, 0.19), window.__t.rms(0, 0.31, 0.49), window.__t.rms(0, 0.61, 0.79), window.__t.rms(0, 0.91, 1.09)])
ok(echo[0] < 1e-3 && Math.abs(echo[1] / (0.6 / Math.SQRT2) - 1) < 0.01, `эхо 300 мс, только эффект: прямого звука нет (${echo[0].toExponential(1)}), первый повтор ${echo[1].toFixed(4)} ≈ 0,4243`)
ok(Math.abs(echo[2] / echo[1] - 0.5) < 0.01 && Math.abs(echo[3] / echo[2] - 0.5) < 0.01, `повторы 50%: ${(echo[2] / echo[1]).toFixed(4)}, ${(echo[3] / echo[2]).toFixed(4)}`)

section('Выровнять')
await ev((id) => window.__t.only(id), ids.tone)
await ev((id) => window.__sound.levelSelected(id), ids.tone)
const lev = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).props.volume.v, ids.tone)
const wantLev = Math.pow(10, (-16 - dB(0.5)) / 20)
ok(Math.abs(lev / wantLev - 1) < 0.005, `тон 0,5 в обоих каналах — −6,02 LUFS: громкость ${(lev * 100).toFixed(2)}%, под −16 LUFS нужно ${(wantLev * 100).toFixed(2)}%`)
await ev(() => window.__t.mix())
const lufs = await ev(() => window.__sound.loudnessOf(window.__buf))
ok(Math.abs(lufs.lufs + 16) < 0.05, `после «Выровнять» итог ${lufs.lufs.toFixed(3)} LUFS`)
await ev((id) => window.__t.only(id), ids.clicks)
await ev((id) => window.__sound.levelSelected(id), ids.clicks)
const levC = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).props.volume.v, ids.clicks)
ok(Math.abs(levC * 0.95 / ceiling - 1) < 1e-3, `редкие щелчки 0,95: громкость ${(levC * 100).toFixed(2)}% — упёрлась в пик −1 дБ, а не в среднюю громкость`)
const undoLev = await ev((id) => { window.__history.undo(); return window.__editor.getState().clips.find((c) => c.id === id).props.volume.v }, ids.clicks)
ok(undoLev === 1, `одна отмена возвращает громкость: ${undoLev}`)

section('Улучшить голос, порядок, разрез, копия')
await ev((id) => { window.__t.only(id); window.__editor.getState().select(id) }, ids.tone)
await ev((id) => window.__sound.addSelectedVoiceChain(id), ids.tone)
const voice = await ev((id) => {
  const c = window.__editor.getState().clips.find((x) => x.id === id)
  const v = (e, k) => c.props[`fx:${e.type}:${e.id}.${k}`].v
  return { types: c.effects.map((e) => e.type), cut: v(c.effects[0], 'lowCut'), mid: [v(c.effects[0], 'midFreq'), v(c.effects[0], 'mid')], high: v(c.effects[0], 'high'), ratio: v(c.effects[1], 'ratio'), ceil: v(c.effects[2], 'ceiling') }
}, ids.tone)
ok(voice.types.join() === 'a-eq,a-comp,a-limit' && voice.cut === 80 && voice.mid.join() === '300,-3' && voice.high === 3 && voice.ratio === 3 && voice.ceil === -1, `«Улучшить голос»: ${voice.types.join(' → ')}, срез 80 Гц, 300 Гц −3 дБ, высокие +3, сжатие 3:1, потолок −1`)
await ev(() => window.__t.mix())
const vp = await ev(() => Math.max(window.__t.peak(0, 0, 2), window.__t.peak(1, 0, 2)))
ok(vp <= ceiling + 1e-6, `цепочка голоса держит потолок: пик ${vp.toFixed(6)}`)
await ev((id) => { const c = window.__editor.getState().clips.find((x) => x.id === id); window.__effects.moveEffect(id, c.effects[2].id, 0) }, ids.tone)
const moved = await ev((id) => window.__editor.getState().clips.find((x) => x.id === id).effects.map((e) => e.type).join(), ids.tone)
ok(moved === 'a-limit,a-eq,a-comp', `перестановка в стеке: ${moved}`)
const split = await ev((id) => {
  window.__t.up(id, { fadeIn: 0.3, fadeOut: 0.4 })
  const r = window.__cuts.splitClip(id, 1)
  const cs = window.__editor.getState().clips
  const a = cs.find((c) => c.id === id), b = cs.find((c) => c.id === r)
  const fx = (c) => c.effects.map((e) => `${e.type}:${c.props[`fx:${e.type}:${e.id}.${e.type === 'a-eq' ? 'lowCut' : e.type === 'a-comp' ? 'ratio' : 'ceiling'}`].v}`).join()
  return { a: [a.fadeIn, a.fadeOut, fx(a)], b: [b.fadeIn, b.fadeOut, fx(b)], r }
}, ids.tone)
ok(split.a[0] === 0.3 && split.a[1] === 0 && split.b[0] === 0 && split.b[1] === 0.4 && split.a[2] === split.b[2] && split.a[2].includes('a-eq:80'), `разрез: слева появление ${split.a[0]} и без затухания, справа без появления и затухание ${split.b[1]}, эффекты у обеих (${split.b[2]})`)
const joined = await ev(({ a, b }) => { window.__cuts.joinPair(a, b); const c = window.__editor.getState().clips.find((x) => x.id === a); return [c.fadeIn, c.fadeOut, c.duration] }, { a: ids.tone, b: split.r })
ok(joined[0] === 0.3 && joined[1] === 0.4 && Math.abs(joined[2] - 2) < 1e-9, `склейка: появление ${joined[0]}, затухание справа ${joined[1]}`)
const copy = await ev((id) => {
  const cid = window.__edit.duplicateClip(id, false)
  const cs = window.__editor.getState().clips, a = cs.find((c) => c.id === id), b = cs.find((c) => c.id === cid)
  return { same: JSON.stringify(a.effects) === JSON.stringify(b.effects) && a.fadeIn === b.fadeIn && a.fadeOut === b.fadeOut && a.effects.every((e) => Object.keys(a.props).filter((p) => p.includes(e.id)).every((p) => b.props[p]?.v === a.props[p].v)), cid }
}, ids.tone)
ok(copy.same, 'копия слоя: те же звуковые эффекты, их значения, появление и затухание')
await ev((id) => window.__edit.removeClip(id), copy.cid)

section('Видео со звуком: отделить и соединить, кадр не меняется')
const { video } = fixtures()
await importFile(page, video, Object.keys(files).length + 1)
const vid = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'video').id)
await ev((id) => { const S = window.__editor; S.getState().select(id); window.__playback.seek(0.5) }, vid)
const before = await ev(async () => { const { data } = await window.__frame.framePixels(15); let h = 0; for (let i = 0; i < data.length; i += 7) h = (h * 31 + data[i]) | 0; return h })
const veq = await ev((id) => window.__effects.addEffect(id, 'a-eq', { low: 4 }), vid)
const after = await ev(async () => { const { data } = await window.__frame.framePixels(15); let h = 0; for (let i = 0; i < data.length; i += 7) h = (h * 31 + data[i]) | 0; return h })
ok(before === after && veq, 'звуковой эффект на видео не меняет кадр')
const vfx = await ev(() => window.__fx.EFFECTS.some((d) => d.type.startsWith('a-')))
const menuLabels = await ev(async (id) => { const m = await import('/src/components/timeline/menus.tsx'); return m.effectMenu(id).map((x) => x.label ?? x.title) }, vid).catch(() => null)
ok(!vfx && (menuLabels === null || !menuLabels.some((l) => ['Эквалайзер', 'Реверб', 'Эхо', 'Компрессор'].includes(l))), 'звуковые эффекты не попадают в список и меню визуальных')
await ev((id) => { window.__t.prop(id, 'pan', -0.5); window.__t.up(id, { fadeIn: 0.2 }) }, vid)
const det = await ev((id) => {
  const aid = window.__audio.detachAudio(id)
  const cs = window.__editor.getState().clips, v = cs.find((c) => c.id === id), a = cs.find((c) => c.id === aid)
  return { aid, v: v.effects.filter((e) => e.type.startsWith('a-')).length, a: [a.props.pan.v, a.fadeIn, a.effects.map((e) => e.type).join(), a.props[`fx:a-eq:${a.effects[0]?.id}.low`]?.v] }
}, vid)
ok(det.v === 0 && det.a[0] === -0.5 && det.a[1] === 0.2 && det.a[2] === 'a-eq' && det.a[3] === 4, `отделить звук: у звукового слоя панорама ${det.a[0]}, появление ${det.a[1]}, ${det.a[2]} (низкие ${det.a[3]}), у видео звуковых эффектов нет`)
const join = await ev(({ id, aid }) => {
  window.__audio.joinAudio(aid)
  const v = window.__editor.getState().clips.find((c) => c.id === id)
  return [v.noAudio, v.props.pan.v, v.fadeIn, v.effects.map((e) => e.type).join()]
}, { id: vid, aid: det.aid })
ok(join[0] === false && join[1] === -0.5 && join[2] === 0.2 && join[3] === 'a-eq', `соединить: видео снова со звуком, панорамой ${join[1]}, появлением ${join[2]} и эквалайзером`)

section('Перезагрузка')
const snap = await ev((id) => { const c = window.__editor.getState().clips.find((x) => x.id === id); return JSON.stringify([c.fadeIn, c.fadeOut, c.effects, Object.entries(c.props).filter(([p]) => p === 'pan' || p.startsWith('fx:a-')).sort()]) }, ids.tone)
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__editor && window.__editor.getState().clips.length > 0 && !!window.__sound)
await wait(600)
await installHelpers()
const back = await ev((id) => { const c = window.__editor.getState().clips.find((x) => x.id === id); return c && JSON.stringify([c.fadeIn, c.fadeOut, c.effects, Object.entries(c.props).filter(([p]) => p === 'pan' || p.startsWith('fx:a-')).sort()]) }, ids.tone)
ok(back === snap, 'после перезагрузки: появление, затухание, звуковые эффекты и их числа те же')

section('Интерфейс: раздел «Звук», меню, ручки появления')
await ev((id) => { window.__t.only(id); window.__editor.setState({ selection: [id] }); window.__playback.seek(0) }, ids.tone)
await wait(300)
await page.locator('[data-add-audio-effect]').click()
// «Реверб» есть и в постоянной библиотеке слева. Здесь нужен пункт всплывшего меню справа.
const menu = page.locator('body > .pop')
const menuItems = await menu.locator('button').allInnerTexts()
await menu.getByRole('button', { name: 'Реверб', exact: true }).click()
await wait(150)
const cards = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.map((e) => e.type), ids.tone)
ok(cards.join() === 'a-reverb' && (await page.locator('[data-section="Звук"] [data-effect]').count()) === 1, `«Звуковой эффект» → «Реверб» мышью: карточка в разделе «Звук» (меню: ${menuItems.join(', ') || 'открыто'})`)
ok((await page.locator('[data-section="Эффекты"] [data-effect]').count()) === 0 && (await page.locator('[data-section="Звук"] [data-effect-masks]').count()) === 0, 'в «Эффектах» его нет, масок у звуковой карточки нет')
await page.locator('[data-voice-chain] button').click()
await wait(200)
ok((await page.locator('[data-section="Звук"] [data-effect]').count()) === 4 && (await page.locator('[data-eq-graph] path').count()) === 2, '«Улучшить голос» кнопкой: ещё три карточки, у эквалайзера график АЧХ')
await page.keyboard.press('Meta+KeyZ')
await wait(200)
ok((await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.length, ids.tone)) === 1, 'одна отмена убирает всю цепочку голоса')
await ev((id) => window.__effects.addVoiceChain(id), ids.tone)
await ev((id) => window.__t.up(id, { fadeIn: 0.4, fadeOut: 0.6 }), ids.tone)
await wait(200)
// Выключатель эффектов на строке звукового слоя: та же строка, что и у имени
const nameBox = await page.locator('[data-layer-name]', { hasText: '13-tone' }).first().boundingBox()
const switches = page.locator('[data-row-switch="effects"]')
let fxSwitch = null
for (let i = 0; i < await switches.count(); i++) { const b = await switches.nth(i).boundingBox(); if (b && Math.abs(b.y + b.height / 2 - (nameBox.y + nameBox.height / 2)) < 8) fxSwitch = switches.nth(i) }
await fxSwitch.click()
const fxOff = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).fxOn, ids.tone)
await fxSwitch.click()
const fxBack = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).fxOn, ids.tone)
ok(fxOff === false && fxBack === true, 'выключатель «fx» на строке звукового слоя выключает и включает его эффекты')
await wait(200)
const section13 = page.locator('[data-section="Звук"]')
await section13.scrollIntoViewIfNeeded()
await section13.screenshot({ path: path.join(path.dirname(new URL(import.meta.url).pathname), 'out', 'v2-13-panel-audio.png') })
// Ручка появления на клипе: тянуть вправо на 0,5 с
await ev((id) => window.__t.up(id, { fadeIn: 0, fadeOut: 0 }), ids.tone)
await wait(150)
const clipBox = await page.locator(`[data-clip="${ids.tone}"]`).boundingBox()
await page.mouse.move(clipBox.x + clipBox.width / 2, clipBox.y + clipBox.height / 2)
await wait(100)
const hb = await page.locator(`[data-clip="${ids.tone}"] [data-fade-handle="fadeIn"]`).boundingBox()
const pps = clipBox.width / 2
await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
await page.mouse.down()
await page.mouse.move(hb.x + hb.width / 2 + pps * 0.25, hb.y + hb.height / 2, { steps: 6 })
await page.mouse.move(hb.x + hb.width / 2 + pps * 0.5, hb.y + hb.height / 2, { steps: 6 })
await page.mouse.up()
const fi = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).fadeIn, ids.tone)
ok(Math.abs(fi - 0.5) < 1 / 30 + 1e-9 && Math.abs(fi * 30 - Math.round(fi * 30)) < 1e-9, `ручка появления мышью на 0,5 с: ${fi.toFixed(3)} с, по кадрам проекта`)
await shot('v2-13-clip-fades', true)
await page.keyboard.press('Meta+KeyZ')
await wait(150)
ok((await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).fadeIn, ids.tone)) === 0, 'одна отмена возвращает появление')

section('Таймлайн: раздел «Звук» с эффектами')
await ev((id) => { window.__t.up(id, { fadeIn: 0.4, fadeOut: 0.6 }); const c = window.__editor.getState().clips.find((x) => x.id === id); window.__keys.toggleExpanded(c.track) }, ids.tone)
await wait(300)
const tl = { eq: await page.locator('button span[title="Эквалайзер"]').count(), comp: await page.locator('button span[title="Компрессор"]').count(), fx: await page.locator('button span[title="Эффекты"]').count(), sound: await page.locator('button span[title="Звук"]').count(), pan: await page.locator('[data-prop="pan"] [data-prop-label]').count() }
ok(tl.sound === 1 && tl.eq === 1 && tl.comp === 1 && tl.fx === 0 && tl.pan >= 2, `раскрытый звуковой слой: «Звук» → Громкость, Панорама и подразделы эффектов; раздела «Эффекты» нет (${JSON.stringify(tl)})`)
await shot('v2-13-timeline', true)

section('Живая правка при воспроизведении: тот же поток, без щелчков')
await ev((id) => { window.__t.only(id); window.__editor.getState().select(id) }, ids.tone)
await wait(200)
await ev(() => window.__playback.play())
await page.waitForFunction(() => window.__playback.engine?.started && window.__playback.engine.audio.size > 0 && window.__playback.masterNode, null, { timeout: 5000 })
const live = await ev(async (id) => {
  const pb = window.__playback, ctx = pb.masterNode.context
  const stream = pb.engine.audio.get(id)
  // Запись мастера в AudioWorklet: каждый блок по 128 сэмплов, без потерь; к колонкам не идёт
  const src = `registerProcessor('rec13', class extends AudioWorkletProcessor { process(i) { if (i[0][0]) this.port.postMessage(i[0][0].slice()); return true } })`
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([src], { type: 'application/javascript' })))
  const sp = new AudioWorkletNode(ctx, 'rec13'), rec = []
  sp.port.onmessage = (e) => rec.push(e.data)
  pb.masterNode.disconnect(ctx.destination)
  pb.masterNode.connect(sp)
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const c = () => window.__editor.getState().clips.find((x) => x.id === id)
  await sleep(250)
  window.__t.prop(id, 'volume', 0.6)
  await sleep(200)
  window.__t.prop(id, 'pan', -0.5)
  await sleep(200)
  const eq = window.__effects.addEffect(id, 'a-eq', { low: 6 })
  await sleep(200)
  window.__t.prop(id, `fx:a-eq:${eq}.mid`, 4)
  await sleep(200)
  window.__t.prop(id, `fx:a-eq:${eq}.mid`, -4)
  await sleep(250)
  const same = pb.engine?.audio.get(id) === stream
  const meter = pb.levels()
  pb.masterNode.disconnect(sp)
  pb.masterNode.connect(ctx.destination)
  const all = new Float32Array(rec.reduce((n, r) => n + r.length, 0))
  let o = 0
  for (const r of rec) { all.set(r, o); o += r.length }
  let start = all.findIndex((v) => Math.abs(v) > 0.05)
  let maxStep = 0, peak = 0
  for (let i = start + 1; i < all.length; i++) { maxStep = Math.max(maxStep, Math.abs(all[i] - all[i - 1])); peak = Math.max(peak, Math.abs(all[i])) }
  const win = Math.round(ctx.sampleRate * 0.005), rms = []
  for (let i = start + win * 4; i + win < all.length; i += win) { let s = 0; for (let j = i; j < i + win; j++) s += all[j] * all[j]; rms.push(Math.sqrt(s / win)) }
  return { same, maxStep, peak, rate: ctx.sampleRate, minRms: Math.min(...rms), meter, n: all.length, eq: !!c().effects.length }
}, ids.tone)
await ev(() => window.__playback.pause())
const stepLimit = live.peak * 2 * Math.PI * 1000 / live.rate * 1.25
ok(live.same && live.eq, 'громкость, панорама, новый эффект и смена его ступеней — поток тот же, не пересоздан')
ok(live.n > live.rate && live.maxStep <= stepLimit, `без щелчков: наибольший шаг между сэмплами ${live.maxStep.toFixed(4)} при пределе гладкой волны ${stepLimit.toFixed(4)} (пик ${live.peak.toFixed(3)}, 1 кГц при ${live.rate} Гц, +25% на плавные смены)`)
ok(live.minRms > 0.1, `без провалов при замене узлов: наименьший RMS за 5 мс ${live.minRms.toFixed(3)}`)
ok(live.meter[0] > 0.05, `индикатор уровня мастера видит звук: L ${live.meter[0].toFixed(3)}, R ${live.meter[1].toFixed(3)}`)

section('Снимки')
await ev(async () => { window.__playback.play() })
await wait(400)
const meterShown = await page.locator('[data-level-meter]').count()
await page.locator('[data-section="Звук"]').screenshot({ path: path.join(path.dirname(new URL(import.meta.url).pathname), 'out', 'v2-13-meter.png') })
await ev(() => window.__playback.pause())
ok(meterShown === 1, 'индикатор уровня в шапке «Звука» во время воспроизведения')
await wait(200)
ok((await page.locator('[data-level-meter]').count()) === 0, 'на паузе индикатора нет')
await ev((id) => { window.__t.up(id, { muted: false, fadeIn: 0.3, fadeOut: 0.5 }); window.__editor.getState().select(id) }, vid)
await wait(300)
await page.locator('[data-section="Звук"]').scrollIntoViewIfNeeded()
await page.locator('[data-section="Звук"]').screenshot({ path: path.join(path.dirname(new URL(import.meta.url).pathname), 'out', 'v2-13-panel-video.png') })
await shot('v2-13-full')

ok(errors.length === 0, `нет ошибок в консоли${errors.length ? ': ' + errors.join(' | ').slice(0, 300) : ''}`)
await app.close()
finish()
