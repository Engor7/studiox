// Снимки финального проекта: новые панели в широком и узком окне, верх и низ прокрутки.
export async function inspectFinalPanels({ page, shot }) {
  const ev = (fn, arg) => page.evaluate(fn, arg)
  const select = async id => {
    await ev(id => { const s = window.__editor.getState(); s.setSelection([id]); const c = s.clips.find(c => c.id === id); window.__playback.seek(c.start + Math.min(.8, c.duration / 2)) }, id)
    await page.waitForTimeout(100)
    await page.locator('[data-inspector-scroll]').first().evaluate(scroller => { if (scroller) scroller.scrollTop = 0 })
  }
  const ids = await ev(() => {
    const s = window.__editor.getState()
    return { ru: s.clips.find(c => c.subtitles?.lang === 'ru').id, en: s.clips.find(c => c.subtitles?.lang === 'en').id, cut: s.clips.findLast(c => c.kind === 'video' && c.cutout?.applied).id }
  })
  for (const [name, id] of [['grade', 'grade'], ['brush', 'glass-plate'], ['ascii', 'particles'], ['line', 'line'], ['axes', 'axes'], ['text', 'title'], ['music', 'music'], ['cut', ids.cut], ['subs-ru', ids.ru], ['subs-en', ids.en]]) {
    await select(id)
    await shot(`v2-16-panel-${name}`)
    await page.locator('[data-inspector-scroll]').first().evaluate(scroller => { if (scroller) scroller.scrollTop = scroller.scrollHeight })
    await shot(`v2-16-panel-${name}-bottom`)
  }
  await select('flower')
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await shot('v2-16-effect-menu')
  await select('title')
  await page.locator('aside [data-color-trigger]').first().click()
  await shot('v2-16-color')
  await page.keyboard.press('Escape')
  await page.locator('[data-side-tab="anim"]').click()
  await page.locator('[data-anim-library-open]').first().click()
  await shot('v2-16-animation-library')
  await page.keyboard.press('Escape')
  await select(ids.ru)
  await page.locator('[data-sub-styles]').click()
  await shot('v2-16-subtitle-library')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1024, height: 900 })
  for (const [name, id] of [['grade', 'grade'], ['ascii', 'particles'], ['subs', ids.ru], ['text', 'title']]) {
    await select(id)
    await shot(`v2-16-panel-narrow-${name}`)
  }
  await page.setViewportSize({ width: 1512, height: 1100 })
  await select('title')
}
