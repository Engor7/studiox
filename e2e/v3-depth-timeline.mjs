/// Раздел «Глубина» на таймлайне: без работающего блока его нет (раньше был пустой заголовок),
/// с силой — строки сил, с размытием — ещё «Фокус», ключ на редком свойстве — его строка.
import { smoke, ok, section } from './smoke.mjs'

await smoke(async h => {
  const page = h.page
  const number = async (path, value) => {
    const row = page.locator(`aside [data-prop="${path}"]`).first()
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').fill(String(value)); await row.locator('input').press('Enter')
    await h.wait(150)
  }
  /** Ключи строк таймлайна под дорожкой слоя, по порядку. */
  const rows = track => h.ev(track => [...document.querySelectorAll('[data-tl-row]')].map(e => e.getAttribute('data-tl-row'))
    .filter((k, i, a) => a.indexOf(k) === i && (k.startsWith(`s:${track}:`) || k.startsWith(`p:${track}:`))), track)
  const depthRows = async track => (await rows(track)).filter(k => k.includes(':Глубина') || k.includes(':depth.'))

  section('Обычный слой: раздела «Глубина» нет')
  await h.reset([1920, 1080])
  const id = await h.shape()
  await h.select(id); await h.wait()
  const track = await h.ev(id => window.__editor.getState().clips.find(c => c.id === id).track, id)
  await page.locator(`[data-tl-row="t:${track}"] button[title="Показать свойства"]`).first().click(); await h.wait()
  const plain = await rows(track)
  ok(plain.includes(`s:${track}:Трансформ`), `раздел «Трансформ» на месте: ${plain.filter(k => k.startsWith('s:')).join(', ')}`)
  ok(!(await depthRows(track)).length, `пустого заголовка «Глубина» нет: ${(await depthRows(track)).join(', ') || 'нет'}`)
  // Ни одного раздела без строк под ним (у открытых разделов)
  const empty = await h.ev(track => {
    const keys = [...new Set([...document.querySelectorAll('[data-tl-row]')].map(e => e.getAttribute('data-tl-row')))].filter(k => k.startsWith(`s:${track}:`) || k.startsWith(`p:${track}:`))
    return keys.filter((k, i) => k.startsWith('s:') && window.__editor.getState().sectionOpen[k.slice(2)] !== false && !(keys[i + 1]?.startsWith('p:')))
  }, track)
  ok(!empty.length, `нет открытых разделов без строк: ${empty.join(', ') || 'нет'}`)
  await h.shot('v3-depth-timeline-plain')

  section('Блок включён в инспекторе: строки сил')
  await page.locator('[data-tool3d]').click(); await h.wait()
  const btn = page.locator('[data-depth-block] [data-disclosure="Глубина"] > button').first()
  if (await btn.getAttribute('aria-expanded') !== 'true') await btn.click()
  await h.wait()
  await number('depth.dark', 50)
  const on = await depthRows(track)
  const want = ['dark', 'fog', 'bright', 'blur'].map(p => `p:${track}:depth.${p}`)
  ok(on[0] === `s:${track}:Глубина` && want.every(k => on.includes(k)), `раздел и четыре силы: ${on.join(', ')}`)
  ok(!on.includes(`p:${track}:depth.focus`) && !on.some(k => /depth\.(near|far|maxBlur|chroma|stretch|dim|zone|fogColor)$/.test(k)), 'без размытия нет «Фокуса», «Вид размытия» на таймлайне не показан')

  section('Размытие вне фокуса: появляется «Фокус»')
  await number('depth.blur', 20)
  const blur = await depthRows(track)
  ok(blur.includes(`p:${track}:depth.focus`) && blur.length === 6, `строки: ${blur.join(', ')}`)
  await h.ev(track => document.querySelector(`[data-tl-row="s:${track}:Глубина"]`).scrollIntoView({ block: 'start' }), track); await h.wait()
  await h.shot('v3-depth-timeline-on')

  section('Ключ на силе ставится со строки таймлайна')
  const before = await h.ev(id => window.__editor.getState().clips.find(c => c.id === id).props['depth.dark'].keys.length, id)
  await page.locator(`[data-tl-row="p:${track}:depth.dark"] [data-prop="depth.dark"] button`).first().click(); await h.wait()
  const after = await h.ev(id => window.__editor.getState().clips.find(c => c.id === id).props['depth.dark'].keys.length, id)
  ok(before === 0 && after === 1, `ключ поставлен с таймлайна: было ${before}, стало ${after}`)
  await page.keyboard.press('Meta+z'); await h.wait()

  section('Блок выключен: раздел пропадает; ключ на редком — только его строка')
  await number('depth.dark', 0); await number('depth.blur', 0)
  ok(!(await depthRows(track)).length, `силы по нулям — раздела нет: ${(await depthRows(track)).join(', ') || 'нет'}`)
  await h.ev(id => window.__keys.toggleKey(id, 'depth.near'), id); await h.wait()
  const only = await depthRows(track)
  ok(only.length === 2 && only[1] === `p:${track}:depth.near`, `ключ на «Спереди» — раздел только с его строкой: ${only.join(', ')}`)
})
