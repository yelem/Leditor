// Application icon generation (PNG + ICO + ICNS) with no external assets.
// Draws the app mark: an amber paw on a graphite tile. Run: node scripts/make-icons.mjs
import { writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import png2icons from 'png2icons'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SIZE = 1024

// --- Drawing into an RGBA buffer ---
// Shapes are signed distance fields (negative inside, in pixels); a pixel's
// coverage is taken from the distance, so every edge is anti-aliased.
const rgba = Buffer.alloc(SIZE * SIZE * 4) // transparent background

const clamp01 = (v) => Math.min(1, Math.max(0, v))
const mix = (a, b, t) => a + (b - a) * t
/** Smooth union: blends two shapes with a fillet of radius ~k. */
const smin = (a, b, k) => {
  const h = clamp01(0.5 + (0.5 * (b - a)) / k)
  return mix(b, a, h) - k * h * (1 - h)
}
const sdRoundRect = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - hw + r
  const qy = Math.abs(y - cy) - hh + r
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}
/** Ellipse rotated by `deg` (approximate distance, exact enough for edges). */
const sdEllipse = (x, y, cx, cy, rx, ry, deg = 0) => {
  const a = (deg * Math.PI) / 180
  const dx = x - cx
  const dy = y - cy
  const u = dx * Math.cos(a) + dy * Math.sin(a)
  const v = -dx * Math.sin(a) + dy * Math.cos(a)
  const k = Math.hypot(u / rx, v / ry)
  return (k - 1) * Math.min(rx, ry)
}

// Tile: graphite, matching the app's dark theme.
const sdTile = (x, y) => sdRoundRect(x, y, 512, 512, 464, 464, 220)
const tileColor = (y) => {
  const t = y / SIZE
  return [52 - 22 * t, 52 - 22 * t, 56 - 22 * t]
}

// Paw, shifted so it sits optically centred on the tile.
const OY = -18
// Main pad: a rounded top over three soft lobes at the heel.
const sdPad = (x, y) => {
  let d = sdEllipse(x, y, 512, 610 + OY, 150, 120)
  d = smin(d, sdEllipse(x, y, 396, 724 + OY, 112, 96), 80)
  d = smin(d, sdEllipse(x, y, 512, 748 + OY, 108, 92), 80)
  d = smin(d, sdEllipse(x, y, 628, 724 + OY, 112, 96), 80)
  return d
}
// Toes: four ovals fanned out around the pad.
const TOES = [
  [292, 452, 66, 86, -28],
  [424, 338, 72, 94, -9],
  [600, 338, 72, 94, 9],
  [732, 452, 66, 86, 28]
]
const sdPaw = (x, y) =>
  Math.min(sdPad(x, y), ...TOES.map(([cx, cy, rx, ry, deg]) => sdEllipse(x, y, cx, cy + OY, rx, ry, deg)))
// Amber at the toes to orange at the heel.
const pawColor = (y) => {
  const t = clamp01((y - 240) / 640)
  return [255 - 9 * t, 176 - 82 * t, 64 - 34 * t]
}

for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const px = x + 0.5
    const py = y + 0.5
    const tile = clamp01(0.5 - sdTile(px, py))
    if (tile <= 0) continue
    const paw = clamp01(0.5 - sdPaw(px, py))
    const bg = tileColor(py)
    const fg = pawColor(py)
    const i = (y * SIZE + x) * 4
    for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(mix(bg[c], fg[c], paw))
    rgba[i + 3] = Math.round(tile * 255)
  }
}

// --- PNG encoding (RGBA, 8-bit) ---
const crcTable = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
const crc32 = (buf) => {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8 // bit depth
ihdr[9] = 6 // RGBA
const stride = SIZE * 4
const raw = Buffer.alloc((stride + 1) * SIZE)
for (let y = 0; y < SIZE; y++) {
  raw[y * (stride + 1)] = 0
  rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride)
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
])

writeFileSync(join(root, 'resources', 'icon.png'), png)
writeFileSync(join(root, 'resources', 'icon.ico'), png2icons.createICO(png, png2icons.BICUBIC, 0, false, true))
writeFileSync(join(root, 'resources', 'icon.icns'), png2icons.createICNS(png, png2icons.BICUBIC, 0))
console.log('Icons ready: resources/icon.{png,ico,icns}')
