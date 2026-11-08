// Снимки инспектора: длинное окно, все разделы.
import { fixtures, importFile, open } from './lib.mjs'
const { video } = fixtures()
const app = await open({ viewport: { width: 1512, height: 1700 } })
const { page, shot } = app
await importFile(page, video, 1)
await page.waitForTimeout(600)
await page.evaluate(() => {
  const S = window.__editor
  const V = S.getState().clips[0].id
  const k = window.__keys
  k.toggleAnim(V, 'rotation')
  window.__playback.seek(1)
  k.writeProp(V, 'rotation', [0, 0, 12])
  k.toggleAnim(V, 'volume')
  window.__effects.addEffect(V, 'desaturate')
  S.setState({ rowView: { [S.getState().clips[0].track]: { mode: 'all' } } })
})
await page.locator('aside button', { hasText: 'Эффекты' }).click()
await page.waitForTimeout(300)
await shot('70-inspector-video')
await app.close()
