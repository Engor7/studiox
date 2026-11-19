/// Снять публичный сайт-образец в настоящем Chrome, без редактора и без копирования кода сайта.
/// node e2e/ref.mjs <адрес> <имя> [--count 12] [--every 80] [--click <селектор>] [--size 1280x800] [--wait 1500]
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { openBrowser, OUT, TMP } from './lib.mjs'
import { writeStrip } from './strip.mjs'

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      count: { type: 'string', default: '12' },
      every: { type: 'string', default: '80' },
      click: { type: 'string' },
      size: { type: 'string', default: '1280x800' },
      wait: { type: 'string', default: '1500' },
    },
  })
  if (positionals.length !== 2) throw new Error('Запуск: node e2e/ref.mjs <адрес> <имя> [--count 12] [--every 80] [--click <селектор>] [--size 1280x800] [--wait 1500]')
  const [address, name] = positionals
  const url = new URL(address)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Нужен адрес http:// или https://')
  if (!/^[\p{L}\p{N}_-]+$/u.test(name)) throw new Error('Имя: буквы, цифры, дефис и подчёркивание')
  const count = Number(values.count), every = Number(values.every), wait = Number(values.wait)
  const size = /^(\d+)x(\d+)$/.exec(values.size)
  if (!Number.isInteger(count) || count < 1 || !Number.isFinite(every) || every < 0 || !Number.isFinite(wait) || wait < 0 || !size || Number(size[1]) < 1 || Number(size[2]) < 1) throw new Error('Проверьте count, every, wait и размер окна ШИРИНАxВЫСОТА')
  const dir = path.join(TMP, 'ref', name)
  fs.mkdirSync(dir, { recursive: true })
  const app = await openBrowser({ viewport: { width: Number(size[1]), height: Number(size[2]) }, dsf: 1 })
  try {
    const page = app.ctx.pages()[0] ?? await app.ctx.newPage()
    await page.goto(url.href, { waitUntil: 'load' })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(wait)
    // Первый захват Chrome заметно медленнее следующих: прогреваем его до запуска анимации.
    await page.screenshot({ caret: 'initial' })
    if (values.click) await page.locator(values.click).click()
    const start = performance.now(), tiles = []
    let lastMs = 0
    for (let i = 0; i < count; i++) {
      const delay = start + i * every - performance.now()
      if (delay > 0) await page.waitForTimeout(delay)
      const ms = Math.round(performance.now() - start)
      const file = path.join(dir, `${String(i).padStart(3, '0')}.png`)
      // Подготовка скрытой каретки обходит все Shadow DOM и задерживает захват сайта с множеством барабанов.
      const png = await page.screenshot({ path: file, caret: 'initial' })
      tiles.push({ png: png.toString('base64'), label: `${i + 1} · +${ms} мс` })
      lastMs = ms
    }
    const file = await writeStrip(page, path.join(OUT, `ref-${name}.png`), tiles)
    console.log(`Раскадровка: ${file}`)
    console.log(`Отдельные кадры: ${dir} (${count} шт., запрос шага ${every} мс, последний снимок +${lastMs} мс)`)
  } finally {
    await app.close()
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1 })
