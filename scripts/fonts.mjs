// Шрифты программы.
//   pnpm fonts import <папка>     — TTF/OTF из папки в библиотеку (public/library/fonts/), дубли и лишнее — в library-trash/fonts/
//   pnpm fonts google-catalog     — снимок каталога Google Fonts в public/library/google-fonts.json
//   pnpm fonts builtin <семейство>… — семейства Google во встроенные (public/fonts/, в git), дописывает fonts.css
import fs from 'node:fs'
import path from 'node:path'
import { parseFont } from '../src/lib/fontFile.ts'
import { downloadGoogle, faceOf, fetchGoogleCatalog, planFamilies, slug, sortFamilies } from './fonts-core.ts'

const ROOT = path.resolve(import.meta.dirname, '..')
const LIB = path.join(ROOT, 'public/library'), FILES = path.join(LIB, 'fonts'), INDEX = path.join(LIB, 'fonts.json'), CATALOG = path.join(LIB, 'google-fonts.json')
const TRASH = path.join(ROOT, 'library-trash/fonts')
const lines = (list) => `[\n${list.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`
const readJson = (p, fallback) => fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback
const [cmd, ...args] = process.argv.slice(2)

if (cmd === 'google-catalog') {
  const list = await fetchGoogleCatalog()
  fs.writeFileSync(CATALOG, lines(list))
  console.log(`${list.length} семейств, с кириллицей ${list.filter((f) => f.cyr).length} → ${path.relative(ROOT, CATALOG)}`)
} else if (cmd === 'import') {
  const src = path.resolve(args[0] ?? '')
  if (!fs.existsSync(src)) throw new Error(`Нет папки ${src}`)
  const files = []
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(ttf|otf)$/i.test(e.name)) files.push(p) } }
  walk(src)
  const parsed = [], broken = []
  for (const f of files) {
    try { parsed.push({ file: path.relative(src, f), size: fs.statSync(f).size, info: parseFont(fs.readFileSync(f)) }) }
    catch (e) { broken.push({ file: path.relative(src, f), reason: e.message }) }
  }
  const google = new Map(readJson(CATALOG, []).map((g) => [g.family.toLowerCase(), g.style]))
  const index = readJson(INDEX, [])
  const taken = new Set(index.map((f) => f.family.toLowerCase()))
  const { families, rejected } = planFamilies(parsed, (f) => google.get(f.toLowerCase()))
  const used = new Set(fs.existsSync(FILES) ? fs.readdirSync(FILES) : [])
  for (const fam of families) {
    if (taken.has(fam.family.toLowerCase())) { for (const p of fam.faces) rejected.push({ file: p.file, reason: `семейство «${fam.family}» уже в библиотеке` }); continue }
    let dir = slug(fam.family)
    for (let i = 2; used.has(dir); i++) dir = `${slug(fam.family)}-${i}`
    used.add(dir)
    fs.mkdirSync(path.join(FILES, dir), { recursive: true })
    const names = new Set()
    index.push({
      family: fam.family, style: fam.style, cyr: fam.cyr, from: 'files',
      faces: fam.faces.map((p) => {
        const ext = path.extname(p.file).toLowerCase()
        let name = slug(path.basename(p.file, path.extname(p.file)))
        for (let i = 2; names.has(name); i++) name = `${slug(path.basename(p.file, path.extname(p.file)))}-${i}`
        names.add(name)
        fs.copyFileSync(path.join(src, p.file), path.join(FILES, dir, name + ext))
        return faceOf(p, `${dir}/${name}${ext}`)
      }),
    })
  }
  sortFamilies(index)
  fs.writeFileSync(INDEX, lines(index))
  const out = [...rejected, ...broken]
  for (const r of out) { const to = path.join(TRASH, r.file); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(src, r.file), to) }
  fs.writeFileSync(path.join(TRASH, 'rejected.json'), lines([...readJson(path.join(TRASH, 'rejected.json'), []), ...out]))
  console.log(`файлов ${files.length}: семейств ${families.length}, начертаний ${families.reduce((n, f) => n + f.faces.length, 0)}; в корзину ${out.length} (дубли, без букв, нечитаемые)`)
} else if (cmd === 'builtin') {
  const catalog = readJson(CATALOG, [])
  const dir = path.join(ROOT, 'public/fonts')
  let css = ''
  for (const family of args) {
    const g = catalog.find((f) => f.family === family)
    if (!g) throw new Error(`Нет «${family}» в каталоге Google`)
    const { faces } = await downloadGoogle(family, dir, parseFont)
    for (const f of faces) {
      const w = Array.isArray(f.weight) ? f.weight.join(' ') : f.weight
      css += `@font-face {\n  font-family: '${family}';\n  font-style: ${f.italic ? 'italic' : 'normal'};\n  font-weight: ${w};\n  font-display: swap;\n  src: url(/fonts/${f.file}) format('truetype');\n}\n`
    }
    console.log(`{ family: '${family}', weights: [${g.weights.join(', ')}],${g.italic ? ' italic: true,' : ''} style: '${g.style}' },`)
  }
  fs.appendFileSync(path.join(dir, 'fonts.css'), css)
} else {
  console.log('node scripts/fonts.mjs import <папка> | google-catalog | builtin <семейство>…')
}
