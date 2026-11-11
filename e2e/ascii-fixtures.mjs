// Общие материалы для визуальной проверки ASCII.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { FIX } from './lib.mjs'

export function asciiPhoto() {
  const file = path.join(FIX, 'photo.jpg')
  if (!fs.existsSync(file)) execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-Z', '1920', '/System/Library/Wallpapers/.default/DefaultAerial.jpg', '--out', file])
  return file
}

export function asciiVideo() {
  const filmed = path.join(FIX, 'a4b-flower.mp4')
  if (fs.existsSync(filmed)) return filmed
  // Снятый цветок CC0 из примера MDN; панорамирование фото не проверяет живое видео.
  const dir = fs.mkdtempSync(path.join(FIX, 'a4b-source-')), temp = path.join(dir, 'flower.mp4')
  try {
    execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', '--max-time', '30',
      'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4', '--output', temp])
    fs.renameSync(temp, filmed)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  return filmed
}

export async function rocketFixture(page) {
 const file = path.join(FIX, 'a4-rocket.png')
 if (fs.existsSync(file)) return file
 const rocket=await page.evaluate(()=>{
  const canvas=new OffscreenCanvas(700,720),c=canvas.getContext('2d');c.fillStyle='#000';c.fillRect(0,0,700,720)
  const g=c.createLinearGradient(290,0,410,0);g.addColorStop(0,'#ecd8ff');g.addColorStop(.35,'#b879ff');g.addColorStop(.7,'#7526c4');g.addColorStop(1,'#210936');c.fillStyle=g
  c.beginPath();c.moveTo(350,155);c.bezierCurveTo(307,205,304,300,312,369);c.lineTo(273,446);c.lineTo(311,430);c.lineTo(321,454);c.lineTo(379,454);c.lineTo(389,430);c.lineTo(427,446);c.lineTo(388,369);c.bezierCurveTo(396,300,393,205,350,155);c.fill()
  const wings=c.createLinearGradient(270,390,430,390);wings.addColorStop(0,'#fff0ff');wings.addColorStop(.5,'#d896ff');wings.addColorStop(1,'#fff0ff');c.fillStyle=wings
  c.beginPath();c.moveTo(310,350);c.lineTo(269,445);c.lineTo(302,433);c.lineTo(323,377);c.fill();c.beginPath();c.moveTo(390,350);c.lineTo(431,445);c.lineTo(398,433);c.lineTo(377,377);c.fill()
  c.fillStyle='#040206';c.beginPath();c.ellipse(360,285,23,37,-.12,0,Math.PI*2);c.fill()
  const flame=c.createLinearGradient(0,465,0,610);flame.addColorStop(0,'#fff6ed');flame.addColorStop(.25,'#ffb48a');flame.addColorStop(.65,'#ff5b0a');flame.addColorStop(1,'#160000');c.fillStyle=flame
  c.beginPath();c.moveTo(324,465);c.lineTo(376,465);c.bezierCurveTo(382,510,370,565,350,610);c.bezierCurveTo(330,565,318,510,324,465);c.fill()
  return canvas.convertToBlob({type:'image/png'}).then(async b=>Array.from(new Uint8Array(await b.arrayBuffer())))
 })
 fs.writeFileSync(file,Buffer.from(rocket))
 return file
}
