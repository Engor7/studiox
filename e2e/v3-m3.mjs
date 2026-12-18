/// M3: команды редактора для MCP. «Как будто нейросеть»: после подготовки сцены — только runCommand по именам
/// и простыми данными. Черновик по речи (long-ru.mp4), моушн-графика с нуля, плохие вызовы, схемы команд.
/// Запуск: node e2e/v3-m3.mjs | tail -40
import fs from 'node:fs'
import path from 'node:path'
import { FIX, OUT, ok, section, smoke } from './smoke.mjs'

const FPS = 30
const F = 1 / FPS

await smoke(async (h) => {
  const page = h.page
  /** Вызов команды; ошибка — { error } */
  const run = (name, args = {}) => h.ev(async ({ name, args }) => {
    try {
      const r = await window.__commands.runCommand(name, args)
      return JSON.parse(JSON.stringify(r))
    } catch (e) {
      return { error: e.message, typed: e instanceof window.__commands.CommandError }
    }
  }, { name, args })
  const clipsJson = () => h.ev(() => JSON.stringify(window.__editor.getState().clips))
  const savePng = (name, b64) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(b64, 'base64'))
  const norm = (w) => w.toLowerCase().replace(/[^\p{L}]/gu, '')

  await h.reset([1080, 1920], FPS)
  await h.media(path.join(FIX, 'speech/long-ru.mp4'))
  await h.wait(300)
  const start = await clipsJson()
  ok((await run('technical_view')).enabled === false, 'технический просмотр изначально выключен')
  const technical = await run('technical_view', { enabled: true })
  ok(technical.enabled && await h.ev(() => window.__editor.getState().technicalView), 'technical_view включает разметку холста')
  ok(!(await run('technical_view', { enabled: false })).enabled && await clipsJson() === start, 'выключение возвращает обычный вид без правок слоёв')

  // ---------------- черновик по речи ----------------
  section('нейросеть делает черновик')
  const info = await run('project_info')
  const vid = info.layers.find((l) => l.kind === 'video' && l.sound)
  ok(info.fps === FPS && vid && info.duration > 30, `project_info: ${info.width}×${info.height}, ${info.fps} к/с, ${info.duration} с, видео со звуком ${vid?.id}`)
  const crop = { id: vid.id, left: 0.1, right: 0.2, top: 0.15, bottom: 0.05 }
  ok((await run('clip_crop', { ...crop, left: 0.8 })).typed && await clipsJson() === start, 'clip_crop отклоняет пустую рамку без правок')
  const cropped = await run('clip_crop', crop)
  const cp = (await h.clip(vid.id)).props
  ok(cropped.id === vid.id && cp.cropLeft.v === 0.1 && cp.cropRight.v === 0.2 && cp.cropTop.v === 0.15 && cp.cropBottom.v === 0.05, 'clip_crop задаёт все края видео')
  await run('history_undo')
  ok(await clipsJson() === start, 'кадрирование отменяется одним шагом')
  const tr = await run('transcript_get', { clipId: vid.id, lang: 'ru' })
  ok(tr.words?.length > 40 && tr.pauses.length > 0, `transcript_get: ${tr.words?.length} слов, пауз ${tr.pauses?.length}, «${tr.text?.slice(0, 60)}…»`)
  // Фраза «От издателя»: всё до неё — вон
  const i0 = tr.words.findIndex((w, i) => norm(w.text) === 'от' && norm(tr.words[i + 1]?.text ?? '') === 'издателя')
  ok(i0 > 0, `нашли «От издателя»: слово ${i0}, ${tr.words[i0]?.start} с`)
  const phrase = tr.words[i0]
  const prev = tr.words[i0 - 1]
  const cutTo = (prev.end + phrase.start) / 2
  const cut1 = Math.round(cutTo * FPS) / FPS
  const r1 = await run('cut_ranges', { ranges: [[0, cutTo]] })
  ok(Math.abs(r1.seconds - cut1) < 1e-3 && Math.abs(info.duration - r1.duration - cut1) <= F + 1e-3, `cut_ranges: вырезано ${r1.seconds} с (до середины тишины перед фразой ${cut1.toFixed(3)}), ролик ${info.duration} → ${r1.duration} с`)
  const plan = await run('roughcut_plan', { clipId: (await run('project_info')).layers.find((l) => l.kind === 'video').id, fillers: false, retakes: false })
  ok(plan.cuts?.length >= 2 && plan.cuts.every((k) => k.kind === 'pause'), `roughcut_plan: пауз ${plan.cuts?.length}, ${plan.seconds} с`)
  // Убрать из плана самую длинную паузу внутри речи — она должна остаться
  const inner = plan.cuts.filter((k) => k.start > 0.5 && k.end < r1.duration - 0.5)
  const keep = inner.reduce((a, k) => (k.end - k.start > a.end - a.start ? k : a), inner[0])
  const edited = { ...plan, cuts: plan.cuts.map((k) => (k === keep ? { ...k, on: false } : k)) }
  const want = edited.cuts.filter((k) => k.on).reduce((s, k) => s + k.end - k.start, 0)
  const r2 = await run('roughcut_apply', { plan: edited })
  ok(Math.abs(r1.duration - r2.duration - want) <= F + 1e-6, `roughcut_apply: короче на ${(r1.duration - r2.duration).toFixed(3)} с, ждали ${want.toFixed(3)} (±1 кадр)`)
  const title = await run('text_add', { text: 'От издателя', fontSize: 120, position: [540, 300], start: 0, duration: 3 })
  ok(title.id && title.kind === 'text' && title.text === 'От издателя' && (await h.clip(title.id)).uppercase === false, `text_add: заголовок ${title.id}`)
  const shot = await run('frame_png', { time: 1 })
  ok(shot.png?.length > 2000 && shot.width === 288 && shot.height === 512, `frame_png: ${shot.width}×${shot.height}, ${shot.png?.length} символов`)
  if (shot.png) savePng('v3-m3-frame', shot.png)
  const px = await h.ev(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const cv = new OffscreenCanvas(img.width, img.height)
    const g = cv.getContext('2d')
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, img.width, img.height).data
    let lit = 0
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++
    return lit / (d.length / 4)
  }, shot.png)
  ok(px > 0.3, `кадр не пуст: светлых точек ${(px * 100).toFixed(0)}%`)

  section('проверка результата')
  const after = await run('project_info')
  const pieces = after.layers.filter((l) => l.kind === 'video').sort((a, b) => a.start - b.start)
  const first = await run('transcript_get', { clipId: pieces[0].id, lang: 'ru' })
  const head = first.words.filter((w) => !w.sound).slice(0, 2).map((w) => norm(w.text)).join(' ')
  ok(head === 'от издателя', `первая фраза ролика — «${head}»`)
  // Снятая пауза на месте: её место после вырезов → в куске видео, щель между словами не короче паузы
  const at = (t) => t - edited.cuts.filter((k) => k.on && k.end <= t + 1e-6).reduce((s, k) => s + k.end - k.start, 0)
  const mid = at((keep.start + keep.end) / 2)
  const host = pieces.find((p) => p.start <= mid && p.end >= mid)
  const near = host && (await run('transcript_get', { clipId: host.id, lang: 'ru' }))
  const gap = near?.pauses.find((g) => g.start <= mid + 0.05 && g.end >= mid - 0.05)
  // Та же пауза в расшифровке до правок (время до вырезов: + вырезанное в начале)
  const was = tr.pauses.find((g) => g.start - r1.seconds <= (keep.start + keep.end) / 2 && g.end - r1.seconds >= (keep.start + keep.end) / 2)
  ok(gap && was && Math.abs((gap.end - gap.start) - (was.end - was.start)) <= 0.05, `пауза, убранная из плана, на месте: ${gap ? (gap.end - gap.start).toFixed(2) : '—'} с, до правок ${was ? (was.end - was.start).toFixed(2) : '—'} с`)
  const undo = await run('history_undo', { steps: 3 })
  ok((await clipsJson()) === start, `history_undo 3 раза (cut_ranges, roughcut_apply, text_add) — проект как в начале; длина ${undo.duration} с`)

  section('плохие вызовы')
  const hist0 = await h.ev(() => [window.__editor.getState().canUndo, window.__editor.getState().canRedo].join())
  const e1 = await run('project.info')
  ok(e1.typed && /Нет команды «project\.info»/.test(e1.error) && /project_info/.test(e1.error), `неизвестная команда: «${e1.error?.slice(0, 90)}…»`)
  const e2 = await run('clip_split', { id: vid.id })
  ok(e2.typed && /нет обязательного параметра «time»/.test(e2.error), `нет параметра: «${e2.error}»`)
  const e3 = await run('clip_set', { id: 'нет-такого', path: 'opacity', value: 0.5 })
  ok(e3.typed && /Нет слоя с id «нет-такого»/.test(e3.error) && e3.error.includes(vid.id), `неверный id: «${e3.error?.slice(0, 90)}…»`)
  const e4 = await run('clip_set', { id: vid.id, path: 'opacity', value: 'половина' })
  ok(e4.typed && /нужно число/.test(e4.error), `неверный тип: «${e4.error}»`)
  const e5 = await run('clip_set', { id: vid.id, path: 'opactiy', value: 0.5 })
  ok(e5.typed && /clip_props/.test(e5.error), `неверное свойство: «${e5.error?.slice(0, 90)}…»`)
  const e6 = await run('effect_add', { clipId: vid.id, type: 'glow' })
  ok(e6.typed && /Картинка: .*Звук: /.test(e6.error), `неверный эффект: «${e6.error?.slice(0, 80)}…»`)
  ok((await clipsJson()) === start && (await h.ev(() => [window.__editor.getState().canUndo, window.__editor.getState().canRedo].join())) === hist0, 'проект не изменён, история та же')

  section('скорость')
  const normal = await run('clip_get', { id: vid.id })
  ok((await run('clip_speed', { id: vid.id })).typed && (await run('clip_speed', { id: vid.id, speed: 2, duration: 5 })).typed && (await run('clip_speed', { id: vid.id, speed: 40 })).typed && (await clipsJson()) === start, 'clip_speed без скорости, с двумя сразу и вне 0,1–10 — ошибка, проект прежний')
  const quick = await run('clip_speed', { id: vid.id, speed: 1.5, keepPitch: false })
  ok(quick.speed === 1.5 && quick.keepPitch === false && Math.abs(quick.duration - vid.duration / 1.5) < 0.04, `clip_speed 1.5: ${quick.duration} с вместо ${vid.duration}`)
  const tr15 = await run('transcript_get', { clipId: vid.id, lang: 'ru' })
  const pairs = tr15.words?.length === tr.words.length ? tr.words.map((w, i) => Math.abs((tr15.words[i].start ?? tr15.words[i].t0) - (w.start ?? w.t0) / 1.5)) : [Infinity]
  ok(Math.max(...pairs) < 0.05, `речь на 1,5×: ${tr15.words?.length} слов из ${tr.words.length}, время каждого — в полтора раза раньше (до ${Math.max(...pairs).toFixed(3)} с)`)
  const p15 = await run('roughcut_plan', { clipId: vid.id, retakes: false, fillers: false, pauses: { min: 0.4 } })
  const p10 = (await run('history_undo'), await run('roughcut_plan', { clipId: vid.id, retakes: false, fillers: false, pauses: { min: 0.6 } }))
  ok((await clipsJson()) === start && p15.cuts.length > 0 && Math.abs(p15.cuts.length - p10.cuts.length) <= 1 && Math.abs(p15.cuts[0].start - p10.cuts[0].start / 1.5) < 0.12, `паузы на 1,5×: ${p15.cuts.length}, первая с ${p15.cuts[0]?.start} с; на 1×: ${p10.cuts.length}, с ${p10.cuts[0]?.start} с; отмена одним шагом`)
  const exact = await run('clip_speed', { id: vid.id, duration: 10 })
  ok(Math.abs(exact.duration - 10) < 0.04 && Math.abs(exact.speed - vid.duration / 10) < 0.02, `clip_speed duration 10: ${exact.duration} с, ${exact.speed}×`)
  await run('history_undo')
  ok(JSON.stringify(await run('clip_get', { id: vid.id })) === JSON.stringify(normal), 'clip_speed отменяется одним шагом')

  // ---------------- моушн-графика с нуля ----------------
  section('моушн-графика')
  await h.reset([1080, 1920], FPS)
  const bgs = await run('catalog', { what: 'backgrounds' })
  const anims = await run('catalog', { what: 'animations' })
  ok(bgs.length >= 3 && anims.some((a) => a.id === 'spring') && anims.some((a) => a.only === 'text'), `catalog: фонов ${bgs.length}, анимаций ${anims.length}`)
  const bg = await run('background_add', { type: 'bgDeep' })
  const card = await run('shape_add', { shape: 'rect', size: [860, 300], position: [540, 960], color: '#151826', radius: 40, start: 0, duration: 4 })
  const head2 = await run('text_add', { text: '12 500\nподписчиков', uppercase: true, fontSize: 110, position: [540, 960], color: '#ffffff', fontFamily: 'Unbounded', fontWeight: 700, start: 0, duration: 4 })
  ok(head2.box && head2.box.width > 0, `text_add вернул рамку текста: ${JSON.stringify(head2.box)}${head2.outside ? ', вылез за кадр' : ''}`)
  ok(head2.outside === true, 'текст 110 px «ПОДПИСЧИКОВ» шире кадра — outside: true')
  const fit = await run('clip_set', { id: head2.id, path: 'fontSize', value: 76 })
  const head3 = (await run('project_info')).layers.find((l) => l.id === head2.id)
  ok(fit.value === 76 && !head3.outside && head3.box.width < 860, `после fontSize 76 влезает в плашку 860: ширина ${head3.box?.width}`)
  const a1 = await run('clip_animate', { id: card.id, edge: 'enter', preset: 'spring', duration: 0.5 })
  const a2 = await run('clip_animate', { id: head2.id, edge: 'enter', preset: 'text-rise', duration: 0.8 })
  ok(a1.enter && a2.enter, 'clip_animate: появление у плашки и текста')
  const k = await run('clip_keys', { id: card.id, path: 'scale', keys: [{ time: 1.5, value: [1, 1] }, { time: 2, value: [1.08, 1.08], ease: 'outBack' }, { time: 2.6, value: [1, 1] }] })
  const fx = await run('effect_add', { clipId: card.id, type: 'dropShadow' })
  ok(k.keys === 3 && fx.effectId && fx.params.length > 0, `clip_keys: 3 ключа масштаба; effect_add: тень, параметров ${fx.params?.length}`)
  const shuffled = await run('colors_shuffle', { id: bg.id, effectId: bg.effects[0].id })
  const got = await run('clip_get', { id: card.id })
  const deep = await run('clip_get', { id: bg.id })
  ok(shuffled.paths.length === 5 && shuffled.paths.every((p, i) => shuffled.colors[i] === deep.props[p].value.hex && deep.props[p].value.alpha === 1), 'colors_shuffle возвращает записанный цвет и сохраняет альфу')
  const sk = got.props.scale.keys
  ok(sk.length === 3 && Math.abs(sk[1].time - 2) < 1e-6 && sk[1].value[0] === 1.08 && sk[1].ease === 'outBack', `clip_get: ключи ${sk.map((x) => `${x.time} с → ${x.value[0]}`).join(', ')}`)
  const set = await run('clip_set', { id: head2.id, path: 'textColor', value: '#ffd54a', time: 3 })
  ok(set.keys === 1 && set.value.hex === '#ffd54a', `clip_set с time: ключ цвета ${set.value.hex}`)
  const arc = await run('clip_set', { id: head2.id, path: 'textPath', value: 'arc' })
  const tp = await run('clip_props', { id: head2.id })
  ok(arc.value === 'arc' && tp.props.some((p) => p.path === 'tpBend'), 'textPath: arc — у текста появились свойства дуги (tpBend)')
  await run('history_undo')
  const props = await run('clip_props', { id: card.id })
  const revealed = await run('clip_reveal', { id: card.id })
  ok(revealed.id === card.id && (await run('project_info')).selection.join() === card.id, 'clip_reveal выделяет нужную плашку и возвращает её сводку')
  ok(props.props.some((p) => p.path === 'fill' && p.type === 'color') && props.props.some((p) => p.path.startsWith('fx:dropShadow:')), `clip_props: ${props.props.length} свойств, с параметрами тени`)
  for (const [t, name] of [[0.1, 'v3-m3-motion-0'], [2, 'v3-m3-motion-1']]) {
    const s = await run('frame_png', { time: t, maxSize: 540 })
    savePng(name, s.png)
  }
  console.log('  кадры: e2e/out/v3-m3-motion-0.png, v3-m3-motion-1.png, v3-m3-frame.png')
  const grade = await run('effect_add', { clipId: card.id, type: 'colorCorrect', values: { look: 31 } })
  const auto = await run('color_auto', { clipId: card.id, effectId: grade.effectId })
  ok(grade.params.some(x => x.endsWith('.lookAmount')) && Math.abs(auto.exposure) <= 1.25, 'color_auto и встроенный LUT')
  const edits = 12
  await run('history_undo', { steps: edits })
  ok((await h.ev(() => window.__editor.getState().clips.length)) === 0, `history_undo ${edits} раз — пусто: каждая правка — один шаг`)
  void bg

  section('звук')
  await h.reset([1080, 1920], FPS)
  await h.media(path.join(FIX, 'speech/long-ru.mp4'))
  await h.wait(300)
  const sv = (await run('project_info')).layers[0]
  const cats = await run('sound_list')
  ok(cats.categories?.length >= 10 && cats.categories.some((c) => c.id === 'whoosh' && c.name), `sound_list: категорий ${cats.categories?.length}: ${cats.categories?.slice(0, 5).map((c) => `${c.name} ${c.count}`).join(', ')}…`)
  const hits = await run('sound_list', { category: 'impact', shape: 'hit', maxDuration: 2, limit: 5 })
  const shapes = await h.ev(async () => {
    const out = {}
    for (const c of ['impact', 'whoosh', 'riser']) {
      const r = await window.__commands.runCommand('sound_list', { category: c, limit: 200 })
      out[c] = r.sounds.reduce((m, x) => ({ ...m, [x.shape]: (m[x.shape] ?? 0) + 1 }), {})
    }
    return out
  })
  ok(hits.sounds?.length > 0 && hits.sounds.every((x) => x.shape === 'hit' && x.duration <= 2), `удары «hit» до 2 с: ${hits.total}; характер по категориям ${JSON.stringify(shapes)}`)
  const beats = await run('sound_list', { query: 'HEART' })
  const inCat = await run('sound_list', { category: 'foley', query: 'heart' })
  ok(beats.total > 0 && beats.sounds.every((x) => /heart/i.test(x.name) && x.category) && inCat.total > 0 && inCat.total <= beats.total && inCat.sounds.every((x) => /heart/i.test(x.name)), `sound_list query: «heart» ${beats.total} по библиотеке, ${inCat.total} в foley`)
  const whoosh = (await run('sound_list', { category: 'whoosh', limit: 1 })).sounds[0]
  const long = (await run('sound_list', { category: 'riser', minDuration: 10, limit: 1 })).sounds[0]
  const s1 = await run('sound_add', { id: whoosh.id, start: 1.5 })
  const s2 = long ? await run('sound_add', { id: long.id, start: 0, volume: 0.2, duration: 8, fadeOut: 1.5 }) : null
  ok(s1.kind === 'audio' && Math.abs(s1.start - 1.5) < 1e-6 && Math.abs(s1.duration - whoosh.duration) < 0.05, `sound_add: «${s1.name}» с 1,5 с, ${s1.duration} с`)
  const mg = s2 && (await run('clip_get', { id: s2.id }))
  ok(!long || (Math.abs(s2.duration - 8) < 1e-6 && mg.props.volume.value === 0.2 && mg.fields !== undefined), `длинный звук: обрезан до ${s2?.duration} с, громкость ${mg?.props.volume.value}`)
  const look = await run('catalog', { what: 'sound_looks' })
  const lk = await run('sound_look', { clipId: sv.id, look: look[0].id })
  const rv = await run('effect_add', { clipId: sv.id, type: 'a-reverb', values: { mix: 0.3 } })
  ok(lk.effects?.length > 0 && rv.effectId && rv.params.some((x) => x.endsWith('.mix')), `sound_look «${look[0].name}» и effect_add a-reverb: эффектов ${(await run('clip_get', { id: sv.id })).effects.length}`)
  const mv = await run('master_volume', { db: -6 })
  const mi = await run('project_info')
  ok(Math.abs(mv.volume - 0.501) < 1e-3 && mv.db === -6 && Math.abs(mi.masterVolume - 10 ** (-6 / 20)) < 1e-9, `master_volume −6 дБ: множитель ${mv.volume}, в project_info ${mi.masterVolume}`)
  await run('history_undo')
  ok((await run('project_info')).masterVolume === 1, 'общая громкость — один шаг отмены')
  ok(/db/.test((await run('master_volume', {})).error ?? ''), 'master_volume без чисел — понятный отказ')
  const wrong = await run('effect_add', { clipId: s1.id, type: 'gaussBlur' })
  ok(/эффект картинки/.test(wrong.error ?? ''), `эффект картинки на звук — отказ: «${wrong.error ?? 'принят'}»`)
  await run('history_undo', { steps: s2 ? 4 : 3 })
  ok((await run('project_info')).layers.length === 1 && !(await run('project_info')).layers[0].effects, 'отмены по одной: снова только видео без эффектов')

  section('каталоги = реестры редактора')
  const zoneDef = (await run('catalog', { what: 'effects' })).find((x) => x.name === 'Эффекты по глубине')
  ok(zoneDef?.category === 'Карта глубины' && bgs.some((x) => x.name === 'Шёлк'), 'команды различают «Карту глубины» и фон «Шёлк»')
  const reg = await h.ev(async () => {
    const C = window.__commands
    const [fx, sfx, looks, anims, bgs, fonts, sl] = await Promise.all(['effects', 'sound_effects', 'sound_looks', 'animations', 'backgrounds', 'fonts'].map((w) => C.runCommand('catalog', { what: w })).concat([C.runCommand('sound_list')]))
    const lib = await (await fetch('/library/sfx.json')).json()
    const fxMod = await import('/src/render/effects/index.ts')
    const au = await import('/src/lib/audioFx/index.ts')
    const lk = await import('/src/lib/audioFx/looks.ts')
    const an = await import('/src/lib/animationPresets.ts')
    const tx = await import('/src/lib/fonts.ts')
    return {
      fx: [fx.length + bgs.length, fxMod.EFFECTS.length], sfx: [sfx.length, au.AUDIO_FX.length], looks: [looks.length, lk.LOOKS.length],
      anims: [anims.length, an.ANIM_PRESETS.length + an.TEXT_ANIM_PRESETS.length + an.LINE_ANIM_PRESETS.length + an.MODEL_ANIM_PRESETS.length], fonts: [fonts.length, tx.FONTS.length],
      sounds: [sl.categories.reduce((s, c) => s + c.count, 0), lib.length],
    }
  })
  const off = Object.entries(reg).filter(([, [a, b]]) => a !== b)
  ok(!off.length, `каталоги агента совпадают с интерфейсом: ${Object.entries(reg).map(([k, [a]]) => `${k} ${a}`).join(', ')}${off.length ? ` — расходятся ${JSON.stringify(off)}` : ''}`)

  section('v3: счётчик, линии, карусель и модель — командами')
  await h.reset([1080, 1920], FPS)
  const numberText = await h.text('Подписчики', { fontSize: 90 })
  const untouched = await h.text('НЕ МЕНЯТЬ', { fontSize: 30, position: [540, 200, 0] })
  await h.select(untouched)
  let result = await run('counter_set', { id: numberText, from: 980, to: 12500, duration: 2, look: 'flow', suffix: ' подписчиков' })
  const counted = await h.clip(numberText)
  ok(!result.error && counted.counter.mode === 'flow' && counted.counter.suffix === ' подписчиков' && counted.props.count.keys.at(-1).v === 12500 && !(await h.clip(untouched)).counter, 'counter_set: «Поток» 980 → 12 500, соседнее выделение не затронуто')
  await run('history_undo')
  ok(!(await h.clip(numberText)).counter, 'весь counter_set отменяется одним шагом')
  const route = await h.add('Line', { enter: null, path: { closed: false, points: [{ p: [-300, 0], i: [0, 0], o: [180, -230] }, { p: [300, 0], i: [-180, 230], o: [0, 0] }] } })
  const dot = await h.shape([1, 0.75, 0.2, 1], [70, 70])
  result = await run('morph_set', { id: dot, targetId: numberText, style: 'drop', duration: 1, start: 0 })
  const morph = await h.clip(dot)
  ok(!result.error && morph.morph?.style === 'drop' && morph.props.morphProgress.keys[1].f === FPS, 'morph_set создаёт превращение за секунду')
  result = await run('morph_set', { id: numberText, targetId: untouched, start: 0, style: 'magic' })
  ok(result.morph?.style === 'magic' && result.morph.end === 1.8,'Магия и конец перехода через команды')
  ok(!result.error && (await h.clip(numberText)).props.morphProgress.keys[0].f === FPS, 'продолжение цепочки после первого перехода')
  ok(result.morph?.start === 1 && result.morph?.duration === .8, 'команда сообщает фактические границы')
  const intact = await clipsJson()
  const keyEdit = keys => run('clip_keys',{id:numberText,path:'morphProgress',keys})
  ok((await keyEdit([{time:0,value:0},{time:1,value:1}])).typed,'нельзя перенести второй переход на первый через clip_keys')
  ok((await keyEdit([])).typed,'нельзя удалить ключи и оставить связь в цепочке')
  ok((await run('clip_set',{id:dot,path:'morphProgress',time:1,value:.7})).typed,'первый переход должен завершиться')
  ok((await run('clip_move',{id:dot,start:.3})).typed,'нельзя задвинуть первый переход на второй вместе со слоем')
  ok(await clipsJson() === intact,'отклонённые команды не меняют проект')
  ok((await run('morph_set', { id: untouched, targetId: dot })).typed, 'возврат в начало цепочки запрещён')
  await run('history_undo')
  ok(!(await h.clip(numberText)).morph && (await h.clip(dot)).morph, 'отмена только второго перехода')
  await run('history_undo')
  ok(!(await h.clip(dot)).morph, 'отмена превращения одним действием')
  result = await run('motion_line', { id: dot, lineId: route, orient: true })
  ok(!result.error && (await h.clip(dot)).link === route && (await h.clip(dot)).followPath.orient, 'motion_line: привязка к линии и ориентация по ходу')
  result = await run('text_line', { id: numberText, lineId: route, run: true, duration: 2 })
  ok(!result.error && (await h.clip(numberText)).textPath === 'layer' && (await h.clip(numberText)).props.tpShift.keys.length >= 2, 'text_line: буквы на линии, проезд обычными ключами')
  const cards = []
  for (const color of [[0.2, 0.4, 0.9, 1], [0.9, 0.4, 0.2, 1], [0.3, 0.7, 0.5, 1]]) cards.push(await h.shape(color, [250, 320]))
  result = await run('carousel_create', { ids: cards, preset: 'spiral' })
  const carousel = result.id
  ok(!result.error && (await h.clip(carousel)).carousel.form === 'helix' && (await Promise.all(cards.map(id => h.clip(id)))).every(c => c.parent === carousel), 'carousel_create: три карточки в готовой спирали')
  result = await run('carousel_set', { id: carousel, motion: 'steps', loop: true, fit: true })
  ok(!result.error && (await h.clip(carousel)).carousel.motion === 'steps' && (await h.clip(carousel)).carousel.loop, 'carousel_set: шаги, повтор и вписывание')
  result = await run('carousel_set', { id: carousel, form: 'stack', enter: 'rise', exit: 'turn', enterOrder: 'main', exitOrder: 'reverse', fitSteps: true, swipe: 'up', stepEase: 'inOutSine' })
  const anim = (await h.clip(carousel)).carousel
  ok(!result.error && anim.enter === 'rise' && anim.exit === 'turn' && anim.enterOrder === 'main' && anim.exitOrder === 'reverse' && anim.fitSteps && anim.swipe === 'up' && anim.stepEase.fn === 'inOutSine', 'carousel_set: появление и уход, порядок, все за клип, направление и кривая перелистывания')
  result = await run('carousel_set', { id: carousel, preset: 'dial', enter: 'orbit', exit: 'shutter', exitOrder: 'ccw' })
  ok(!result.error && result.carousel.enterOrder === 'cw' && result.carousel.exitOrder === 'ccw' && result.carousel.form === 'circle', 'carousel_set: «Циферблат», появление по часовой, жалюзи против часовой')
  result = await run('carousel_set', { id: carousel, enterStart: 'last', exitStart: 'first' })
  ok(!result.error && result.carousel.enterStart === 'last' && result.carousel.exitStart === 'first', 'carousel_set: отдельный старт обхода кольца')
  result = await run('carousel_set', { id: carousel, preset: 'column', enter: 'trace', enterOrder: 'down', exit: 'trace', exitOrder: 'up' })
  ok(!result.error && result.carousel.enterOrder === 'down' && result.carousel.exitOrder === 'up' && result.carousel.enter === 'trace', 'carousel_set: вертикальный ряд сверху вниз и обратно')
  result = await run('carousel_set', { id: carousel, preset: 'lens', enter: 'wave' })
  ok(!result.error && result.carousel.form === 'lens' && result.carousel.enter === 'wave', 'carousel_set: «Линза» и волна')
  result = await run('clip_set', { id: carousel, path: 'depth.farColor', value: '#ff3300' })
  ok(!result.error && (await h.clip(carousel)).props['depth.farColor'].v.join() === '1,0.2,0,1', 'clip_set: непрозрачный цвет вдали у карусели')
  result = await run('clip_set', { id: carousel, path: 'depth.colorEnd', value: 0.6 })
  ok(!result.error && (await h.clip(carousel)).props['depth.colorEnd'].v === 0.6, 'clip_set: полная сила цвета с 60% глубины')
  result = await run('proximity_set', { id: carousel, mode: 'circle', changes: ['shift','glow'], start: 0, duration: 1 })
  ok(result.proximity?.mode === 'circle' && (await h.clip(carousel)).props['prox.progress'].keys[1].f === FPS, 'proximity_set: круг за секунду, ключи у папки')
  result = await run('proximity_set', { id: carousel, sourceId: dot })
  ok(result.proximity?.sourceId === dot && result.proximity?.changes.join() === 'shift,glow', 'источник меняется без потери откликов')
  ok((await run('proximity_set', { id: carousel, sourceId: carousel })).typed, 'папка не может быть своим источником')
  result = await run('clip_set', { id: carousel, path: 'prox.radius', value: 420 })
  ok(!result.error && (await h.clip(carousel)).props['prox.radius'].v === 420, 'радиус — обычное свойство')
  const proxFx = await run('effect_add', { clipId: carousel, type: 'dim', proximity: true, strength: .4 })
  const proxMix = 'fx:dim:' + proxFx.effectId + '.proxMix'
  ok(proxFx.params?.includes(proxMix) && (await h.clip(carousel)).props[proxMix].v === .4, 'effect_add в списке откликов папки')
  ok((await run('clip_props', { id: carousel })).props.some(d => d.path === proxMix), 'сила доступна для ключей')
  ok((await run('effect_add', { clipId: carousel, type: 'glass', proximity: true })).typed, 'стекло не поддерживает влияние')
  await run('proximity_set', { id: carousel, remove: true })
  ok(!(await h.clip(carousel)).props[proxMix], 'удаление влияния убирает его эффекты')
  ok((await run('effect_add', { clipId: carousel, type: 'dim', proximity: true })).typed, 'эффекту влияния нужна настройка на папке')
  ok(!(await h.clip(carousel)).proximity, 'удаление влияния')
  const model = await h.media(path.join(FIX, 'models/DamagedHelmet.glb'))
  result = await run('model_set', { id: model, show: 'showcase', spin: false })
  const shown = await h.clip(model)
  ok(!result.error && shown.floor && shown.modelEnv === 'studio' && !shown.props.turn.behaviors?.length, 'model_set: витрина, пол, студия, вращение выключено')
  result = await run('model_set', { id: model, floorSpace: 'local' })
  ok(!result.error && result.model.floorSpace === 'local' && (await h.clip(model)).floorSpace === 'local', 'model_set: пол вращается с объектом, режим возвращается в сводке')
  result = await run('model_set', { id: model, floorSpace: 'world' })
  ok(!result.error && result.model.floorSpace === 'world' && (await h.clip(model)).floorSpace === 'world', 'model_set: горизонтальный пол внизу кадра')
  const extraCatalogs = await h.ev(async () => {
    const C = window.__commands, co = await import('/src/lib/counterLooks.ts'), ca = await import('/src/lib/carousel/presets.ts'), mo = await import('/src/lib/modelShow.ts')
    return [
      [(await C.runCommand('catalog', { what: 'counter_looks' })).map(v => v.id), co.COUNTER_LOOKS.map(v => v.id)],
      [(await C.runCommand('catalog', { what: 'carousel_presets' })).map(v => v.id), ca.CAROUSEL_PRESETS.map(v => v.id)],
      [(await C.runCommand('catalog', { what: 'model_shows' })).map(v => v.id), mo.MODEL_SHOWS.map(v => v.id)],
    ].every(([a, b]) => JSON.stringify(a) === JSON.stringify(b))
  })
  ok(extraCatalogs, 'каталоги счётчика, каруселей и подач модели совпадают с интерфейсом по id и порядку')
  const commandState = await clipsJson()
  const invalid = await run('model_set', { id: model, anim: 'НЕСУЩЕСТВУЮЩАЯ' })
  ok(invalid.typed && (await clipsJson()) === commandState, 'неизвестная анимация модели не меняет документ')

  section('v3: настоящий трекинг и привязки — командами')
  await h.reset([1080, 1920], FPS)
  const video = await h.media(path.join(FIX, 'c2-car.mp4'))
  const point = await run('track_point', { id: video, x: 0.715, y: 0.30, radius: 0.05 })
  result = await run('track_run', { id: video, trackId: point.trackId, direction: 'all' })
  ok(!point.error && !result.error && result.good >= 20, `track_point + track_run: фара отследилась, хороших отсчётов ${result.good}`)
  const caption = await h.text('ФАРА', { fontSize: 48, position: [780, 1050, 0] })
  await h.snap('attach-before', 0)
  result = await run('track_follow', { ids: [caption], videoId: video, trackId: point.trackId, scale: true, rotate: false, distAmt: 0.5 })
  await h.snap('attach-after', 0)
  await h.same('attach-before', 'attach-after', 'track_follow прикрепляет без скачка')
  const attached = await h.clip(caption)
  ok(!result.error && attached.follow.scale && !attached.follow.rotate && attached.follow.distAmt === 0.5, 'масштаб, поворот и сила отступа задаются независимо')
  result = await run('video_reframe', { id: video, trackId: point.trackId, hold: [0.5, 0.5], zoom: 1.3, smooth: 0.5 })
  ok(!result.error && (await h.clip(video)).reframe.zoom === 1.3, 'video_reframe: камера за фарой, 130%')
  const inspected = await run('project_info')
  ok(inspected.layers.find(c => c.id === video).tracks[0].id === point.trackId && inspected.layers.find(c => c.id === video).reframe.zoom === 1.3, 'project_info показывает точки и состояние камеры агенту')
  const invalidStart = await clipsJson()
  const badFollow = await run('track_follow', { ids: [video], videoId: video, trackId: point.trackId })
  ok(badFollow.typed && (await clipsJson()) === invalidStart, 'циклическая привязка отклоняется без правки')
  const pointer = await run('line_add', { form: 'straight', draw: false })
  const pins = await run('line_pin', { id: pointer.id, points: [1], videoId: video, trackId: point.trackId })
  ok(pins.length === 1 && pins[0].point === 1 && pins[0].trackId === point.trackId, 'только конец линии закреплён на фаре')
  result = await run('track_point', { id: video, trackId: point.trackId, remove: true })
  ok(!result.error && !(await h.clip(video)).tracks.length && !(await h.clip(caption)).follow, 'удаление точки отвязывает подпись')
  ok(!(await h.clip(pointer.id)).pins.length, 'удаление трекера освобождает конец линии')

  const stroke = await run('draw_path', { clipId: caption, path: [-80,0,0,0,0,0,80,0,0,0,0,0], width: 60, nib: 'flat' })
  ok(stroke.params?.includes(`mask:${stroke.maskId}.progress`) && (await h.clip(caption)).masks.at(-1).pen.nib === 'flat', 'draw_path сохраняет инструмент и возвращает путь прогресса')
  section('Sunburst и управление просмотром')
  await h.reset([640, 360], FPS)
  const [burst] = await run('catalog', { what: 'backgrounds', query: 'radial burst' })
  ok(burst?.type === 'bgSunburst' && burst.presets.length === 8 && burst.params.some(p => p.key === 'spin'), 'поиск Radial Burst возвращает настройки и пресеты')
  const badBurst = await run('background_add', { type: 'bgSunburst', values: { count: 0 } })
  ok(badBurst.typed && (await clipsJson()) === '[]', 'неверный параметр не оставляет пустого слоя')
  const rays = await run('background_add', { type: 'bgSunburst', values: { count: 12, back: 0, c3: '#ff00ff', spin: -15 } })
  const effectId = rays.effects[0].id
  const prop = key => `fx:bgSunburst:${effectId}.${key}`
  const initial = (await h.clip(rays.id)).props
  ok(initial[prop('count')].v === 12 && !initial[prop('back')].v && initial[prop('spin')].v === -15 && initial[prop('c3')].v.join() === '1,0,1,1', 'background_add принимает параметры и цвета лучей')
  await run('effect_set', { clipId: rays.id, effectId, preset: burst.presets.find(p => p.name === 'Неон').index })
  ok((await h.clip(rays.id)).props[prop('mode')].v === 3, 'пресет из каталога включает цвет по кругу')
  const spinKeys = await run('clip_keys', { id: rays.id, path: prop('spin'), keys: [{ time: 0, value: 0 }, { time: 1, value: 30 }] })
  ok(spinKeys.keys === 2, 'скорость вращения фона принимает ключи')
  const started = await run('playback_set', { playing: true, loop: true })
  await h.wait(350)
  const running = await run('project_info')
  const stopped = await run('playback_set', { playing: false, loop: false })
  ok(started.playing && running.playing && running.loopPlayback && running.playhead > 0 && !stopped.playing && !stopped.loopPlayback, 'просмотр, повтор и пауза видны через MCP')

  section('Тепловая волна и анимированные фоны')
  await h.reset([640, 360], FPS)
  for (const [query, type, count] of [['neuro noise', 'bgNeuroNoise', 7], ['grain gradient', 'bgGrainGradient', 7]]) {
    const [def] = await run('catalog', { what: 'backgrounds', query })
    const layer = await run('background_add', { type })
    ok(def?.type === type && def.presets.length === count && layer.effects[0].type === type, query + ' из каталога добавляется командой')
    const prefix = `fx:${type}:${layer.effects[0].id}.`
    const init = type === 'bgNeuroNoise' ? .6 : 0
    ok(def.params.find(p => p.key === 'chaos').def === init && (await h.clip(layer.id)).props[prefix + 'chaos'].v === init, query + ' начальный хаос соответствует каталогу')
    for (const [key, value] of Object.entries({ chaos: .75, variant: 17, eddySize: .45 })) {
      await run('clip_set', { id: layer.id, path: prefix + key, value })
      ok((await h.clip(layer.id)).props[prefix + key].v === value, query + ' меняется ' + key)
    }
  }
  const [heatmap] = await run('catalog', { what: 'effects', query: 'heatmap' })
  const heatTitle = await run('text_add', { text: 'X' })
  const heat = await run('effect_add', { clipId: heatTitle.id, type: 'heatmap', values: { outerGlow: 0.3 } })
  ok(heatmap?.presets.length === 2 && (await h.clip(heatTitle.id)).props[`fx:heatmap:${heat.effectId}.outerGlow`].v === 0.3, 'Heatmap получает размер внешнего свечения')

  const smoothPath = `fx:heatmap:${heat.effectId}.smoothness`
  ok(heatmap.params.find(p => p.key === 'smoothness').def === 1, 'Тепловая волна начинается с плавной палитры')
  await run('clip_set', { id: heatTitle.id, path: smoothPath, value: .65 })
  ok((await h.clip(heatTitle.id)).props[smoothPath].v === .65, 'команда меняет плавность')
  const [foil] = await run('catalog', { what: 'effects', query: 'foil' })
  const metal = await run('effect_add', { clipId: heatTitle.id, type: 'foil', values: { relief: .43 } })
  ok(foil?.presets.length === 4 && (await h.clip(heatTitle.id)).props[`fx:foil:${metal.effectId}.relief`].v === .43, 'Фольга с тиснением на тексте')
  const oldBackgrounds = await run('catalog', { what: 'backgrounds', query: 'bgAurora' })
  const beforeRemoved = await clipsJson()
  const removed = await run('background_add', { type: 'bgAurora' })
  ok(oldBackgrounds.length === 0 && removed.typed && (await clipsJson()) === beforeRemoved, 'удалённый фон отсутствует в каталоге и не добавляется командой')

  section('схемы команд')
  const list = await h.ev(() => window.__commands.describeCommands())
  const bad = list.filter((c) => !/^[a-z_]+$/.test(c.name) || c.description.length < 40 || c.inputSchema.type !== 'object')
  ok(list.length >= 20 && !bad.length, `describeCommands: ${list.length} команд, имена a-z_, описания и схемы есть${bad.length ? ` — плохо: ${bad.map((c) => c.name)}` : ''}`)
  const untyped = list.flatMap((c) => Object.entries(c.inputSchema.properties ?? {}).filter(([, s]) => !s.type && !s.anyOf && !s.enum).map(([k]) => `${c.name}.${k}`))
  ok(!untyped.length, `у каждого параметра есть тип${untyped.length ? ` — нет: ${untyped}` : ''}`)
  const typeErrs = await h.ev(async () => {
    const out = []
    for (const c of window.__commands.describeCommands()) for (const [k, s] of Object.entries(c.inputSchema.properties ?? {})) {
      if (s.anyOf) continue
      const wrong = s.type === 'string' ? 12345 : 'не то'
      try { await window.__commands.runCommand(c.name, { [k]: wrong }) ; out.push(`${c.name}.${k} принял`) } catch (e) { if (!e.message.includes(k)) out.push(`${c.name}.${k}: ${e.message.slice(0, 60)}`) }
    }
    return out
  })
  ok(!typeErrs.length, `неверный тип любого параметра — ошибка с его именем${typeErrs.length ? `: ${typeErrs.slice(0, 4).join('; ')}` : ''}`)
  const styles = await run('subtitle_style')
  ok(styles.filter(s => s.group === 'Пары').length === 6, 'subtitle_style перечисляет пары из библиотеки')
  const lower = await run('text_add', { text: 'ЛЕТО' })
  const upper = await run('text_add', { text: 'в городе' })
  const outline = await run('effect_add', { clipId: upper.id, type: 'knockout', values: { width: 13 } })
  const target = await run('outline_target', { clipId: upper.id, effectId: outline.effectId, targetId: lower.id })
  ok(target.outlines?.[0].targetId === lower.id && (await h.clip(upper.id)).props[outline.params[0]].v === 13, 'обводка 13 пикселей вырезает из нижнего текста')
  const self = await run('outline_target', { clipId: upper.id, effectId: outline.effectId, targetId: upper.id })
  ok(self.typed, 'нельзя вырезать контур из самого источника')
  await run('history_undo')
  ok((await h.clip(upper.id)).effects[0].data === '', 'отмена выбора возвращает все слои ниже')
  const guide = await run('editor_guide')
  const available = guide.split('ТОЛЬКО В ИНТЕРФЕЙСЕ')[0]
  const missing = list.filter(c => c.name !== 'editor_guide' && !new RegExp(`\\b${c.name}\\b`).test(available))
  ok(!missing.length && new Set(list.map(c => c.name)).size === list.length, `каждая команда уникальна и описана среди доступных: пропуски ${missing.map(c => c.name).join(', ') || 'нет'}`)
  ok(typeof guide === 'string' && guide.length > 1500 && /ЗВУК/.test(guide) && guide.includes('ТОЛЬКО В ИНТЕРФЕЙСЕ'), `editor_guide: ${guide.length} символов, есть разделы про звук и ручные действия`)
})
