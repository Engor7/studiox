/// Непрозрачность плашки меняется отдельно от текста.
import { ok, smoke } from './smoke.mjs'

await smoke(async h => {
  const { page, ev } = h
  await h.reset([640, 360])
  await h.photo()
  const id = await h.text('МОРЕ   МОРЕ', { fontSize: 48, position: [320, 180, 0] })
  await h.select(id)
  await h.snap('before')
  await page.keyboard.press('Meta+KeyE')
  await page.locator('[data-fx-picker]').waitFor()
  await page.keyboard.insertText('плашка')
  await page.locator('[data-fx-pick="Плашка"]').click()
  const fx = (await h.clip(id)).effects.find(e => e.type === 'subtitlePlate').id
  const path = 'fx:subtitlePlate:' + fx + '.color'
  const row = page.locator(`[data-effect="${fx}"] [data-prop="${path}"]`)
  const field = row.locator('[data-color-alpha]')
  const set = async percent => {
    await field.locator('[data-numfield]').click()
    await field.locator('input').fill(String(percent))
    await field.locator('input').press('Enter')
  }
  const color = async () => (await h.clip(id)).props[path]
  ok((await color()).v[3] === 0.7, 'по умолчанию 70%')
  await h.wait(350)
  await set(100)
  await h.shot('plate-panel')
  await h.snap('opaque')
  ok((await h.px('opaque', 0.5, 0.5)).join() === '0,0,0,255', 'при 100% между словами сплошной чёрный')
  await h.undo()
  ok((await color()).v[3] === 0.7, 'одна отмена возвращает 70%')
  await set(0)
  await h.snap('zero')
  ok((await h.diff('before', 'zero')).count === 0, 'при 0% фото и текст совпадают до байта')
  await row.locator('button[title^="Включить анимацию"]').click()
  await ev(() => window.__playback.seek(1))
  await h.wait()
  await set(100)
  ok((await color()).keys.map(k => k.v[3]).join() === '0,1', 'ключи непрозрачности от 0 до 100%')
  await h.strip('plate-opacity', [0, 10, 20, 30])
  await h.reloadKeeps(30)
})
