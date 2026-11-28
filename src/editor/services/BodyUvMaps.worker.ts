/// <reference lib="webworker" />
import { packUvIslands } from './packUvIslands'
import type { BodyUvHitMap, BodyUvInput } from './BodyUvMaps'

const size = 1536
const sampleCounts = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4]

function zoneAt(x: number, y: number) {
	if (y >= 1.41) return 0
	if (y >= .77 && Math.abs(x) > .205 + (1.33 - y) * .43) return x < 0 ? 2 : 3
	if (y >= .77) return 1
	return x < 0 ? 4 : 5
}

function drawTattoo(atlas: OffscreenCanvasRenderingContext2D, layer: BodyUvInput['layers'][number], skinFlipY: boolean, hitPixels: Uint16Array, layerIndex: number, onInk: (pixel: number) => void) {
	const { image, skinUvs, sketchUvs, flipY, contrast, opacity } = layer
	const width = image.width, height = image.height
	const source = new OffscreenCanvas(width, height).getContext('2d')!
	source.drawImage(image, 0, 0)
	image.close()
	const ink = source.getImageData(0, 0, width, height).data
	const canvas = new OffscreenCanvas(size, size)
	const context = canvas.getContext('2d')!
	const output = context.createImageData(size, size)
	const inkTone = Uint8Array.from({ length: 256 }, (_, tone) => {
		const srgb = tone / 255
		const linear = srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4
		const adjusted = Math.max(0, Math.min(1, (linear - .5) * contrast + .5))
		return Math.round((adjusted <= .0031308 ? adjusted * 12.92 : 1.055 * adjusted ** (1 / 2.4) - .055) * 255)
	})
	const yAt = (i: number) => (skinFlipY ? 1 - skinUvs[i + 1] : skinUvs[i + 1]) * size
	for (let a = 0; a + 5 < skinUvs.length; a += 6) {
		const b = a + 2, c = a + 4
		const ax = skinUvs[a] * size, bx = skinUvs[b] * size, cx = skinUvs[c] * size
		const ay = yAt(a), by = yAt(b), cy = yAt(c)
		const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
		if (Math.abs(area) < 1e-8) continue
		const left = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
		const top = Math.max(0, Math.floor(Math.min(ay, by, cy)))
		const right = Math.min(size, Math.ceil(Math.max(ax, bx, cx)))
		const bottom = Math.min(size, Math.ceil(Math.max(ay, by, cy)))
		for (let y = top; y < bottom; y++) {
			for (let x = left; x < right; x++) {
				const dx = x + .5 - ax, dy = y + .5 - ay
				const u = (dx * (cy - ay) - dy * (cx - ax)) / area
				const v = ((bx - ax) * dy - (by - ay) * dx) / area
				const w = 1 - u - v
				if (Math.min(u, v, w) < -1e-7) continue
				const su = sketchUvs[a] * w + sketchUvs[b] * u + sketchUvs[c] * v
				const sv = sketchUvs[a + 1] * w + sketchUvs[b + 1] * u + sketchUvs[c + 1] * v
				const sx = Math.max(0, Math.min(width - 1, Math.floor(su * width)))
				const sy = Math.max(0, Math.min(height - 1, Math.floor((flipY ? 1 - sv : sv) * height)))
				const from = (sy * width + sx) * 4, to = (y * size + x) * 4
				for (let channel = 0; channel < 3; channel++) output.data[to + channel] = inkTone[ink[from + channel]]
				output.data[to + 3] = ink[from + 3]
				if (ink[from + 3] * opacity > 16 && Math.min(output.data[to], output.data[to + 1], output.data[to + 2]) < 248) {
					const pixel = y * size + x
					hitPixels[pixel] = layerIndex
					onInk(pixel)
				}
			}
		}
	}
	context.putImageData(output, 0, 0)
	atlas.save()
	atlas.globalCompositeOperation = 'multiply'
	atlas.globalAlpha = opacity
	atlas.drawImage(canvas, 0, 0)
	atlas.restore()
}

function buildMaps({ image, positions, uvs, indices, flipY, layers }: BodyUvInput) {
	const zones = Array.from({ length: 6 }, () => ({
		mask: new Uint8Array(size * size),
		left: size, top: size, right: 0, bottom: 0,
	}))
	const v = (index: number) => (flipY ? 1 - uvs[index + 1] : uvs[index + 1]) * size
	for (let i = 0; i + 2 < indices.length; i += 3) {
		const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2
		const zone = zones[zoneAt(
			(positions[a] + positions[b] + positions[c]) / 3,
			(positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3,
		)]
		const ax = uvs[a] * size, bx = uvs[b] * size, cx = uvs[c] * size
		const ay = v(a), by = v(b), cy = v(c)
		const left = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
		const top = Math.max(0, Math.floor(Math.min(ay, by, cy)))
		const right = Math.min(size, Math.ceil(Math.max(ax, bx, cx)))
		const bottom = Math.min(size, Math.ceil(Math.max(ay, by, cy)))
		const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
		if (area === 0 || left >= right || top >= bottom) continue
		zone.left = Math.min(zone.left, left)
		zone.top = Math.min(zone.top, top)
		zone.right = Math.max(zone.right, right)
		zone.bottom = Math.max(zone.bottom, bottom)
		// Union the four subpixel samples across triangles, including shared edges.
		for (let y = top; y < bottom; y++) {
			for (let x = left; x < right; x++) {
				const pixel = y * size + x
				let coverage = zone.mask[pixel]
				for (let sample = 0; sample < 4 && coverage !== 15; sample++) {
					const bit = 1 << sample
					if (coverage & bit) continue
					const dx = x + ((sample & 1) ? .75 : .25) - ax
					const dy = y + ((sample & 2) ? .75 : .25) - ay
					const u = (dx * (cy - ay) - dy * (cx - ax)) / area
					const v = ((bx - ax) * dy - (by - ay) * dx) / area
					if (u >= 0 && v >= 0 && u + v <= 1) coverage |= bit
				}
				zone.mask[pixel] = coverage
			}
		}
	}

	const atlas = new OffscreenCanvas(size, size)
	const atlasContext = atlas.getContext('2d')!
	atlasContext.drawImage(image, 0, 0, size, size)
	image.close()
	const hitPixels = new Uint16Array(layers.length ? size * size : 0)
	const covered: number[][] = zones.map(() => [])
	layers.forEach((layer, index) => {
		let reached = 0
		drawTattoo(atlasContext, layer, flipY, hitPixels, index + 1, pixel => {
			for (let zone = 0; zone < zones.length; zone++) {
				const flag = 1 << zone
				if (!(reached & flag) && zones[zone].mask[pixel]) {
					covered[zone].push(index + 1)
					reached |= flag
				}
			}
		})
	})
	const zoneHits: BodyUvHitMap[] = []
	const overviewHits = new Uint16Array(layers.length ? size * 1728 : 0)
	const cards = zones.map(({ mask, left, top, right, bottom }) => {
		const width = Math.max(1, right - left)
		const height = Math.max(1, bottom - top)
		const card = new OffscreenCanvas(width, height)
		const ctx = card.getContext('2d')!
		const pixels = ctx.createImageData(width, height)
		const hits = new Uint16Array(layers.length ? width * height : 0)
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const atlasIndex = (top + y) * size + left + x
				pixels.data[(y * width + x) * 4 + 3] = sampleCounts[mask[atlasIndex]] * 63.75
				if (hits.length && mask[atlasIndex]) {
					const value = hitPixels[atlasIndex]
					hits[y * width + x] = value
				}
			}
		}
		zoneHits.push({ width, height, pixels: hits })
		ctx.putImageData(pixels, 0, 0)
		ctx.globalCompositeOperation = 'source-in'
		ctx.drawImage(atlas, -left, -top)
		return card
	})
	const overview = new OffscreenCanvas(size, 1728)
	const context = overview.getContext('2d')!
	const cells = [
		{ zone: 0, x: 368, y: 24, width: 800, height: 380 },
		{ zone: 2, x: 24, y: 428, width: 344, height: 600 },
		{ zone: 1, x: 392, y: 428, width: 752, height: 600 },
		{ zone: 3, x: 1168, y: 428, width: 344, height: 600 },
		{ zone: 4, x: 172, y: 1052, width: 584, height: 652 },
		{ zone: 5, x: 780, y: 1052, width: 584, height: 652 },
	]
	for (const cell of cells) {
		const card = cards[cell.zone]
		const scale = Math.min(cell.width / card.width, cell.height / card.height)
		const width = card.width * scale
		const height = card.height * scale
		const left = cell.x + (cell.width - width) / 2
		const top = cell.y + (cell.height - height) / 2
		context.drawImage(card, left, top, width, height)
		if (overviewHits.length) {
			const source = zoneHits[cell.zone]
			for (let y = Math.ceil(top); y < top + height; y++) {
				for (let x = Math.ceil(left); x < left + width; x++) {
					overviewHits[y * size + x] = source.pixels[Math.floor((y - top) / scale) * source.width + Math.floor((x - left) / scale)]
				}
			}
		}
	}
	return { overview, cards, zoneHits, covered, overviewHits }
}

const worker = self as unknown as DedicatedWorkerGlobalScope
worker.onmessage = async ({ data }: MessageEvent<BodyUvInput>) => {
	try {
		const { overview, cards, zoneHits, covered, overviewHits } = buildMaps(data)
		const previewHits = zoneHits.slice()
		const encode = (canvas: OffscreenCanvas) => canvas.convertToBlob({ type: 'image/png' })
		const originals = cards.map(encode)
		const [overviewPng, zones, previews] = await Promise.all([
			encode(overview),
			Promise.all(originals),
			Promise.all(cards.map((card, index) => {
				const packed = packUvIslands(card, data.layers.length ? (source, destination, width, height) => {
					if (previewHits[index] === zoneHits[index]) previewHits[index] = { width, height, pixels: new Uint16Array(width * height) }
					previewHits[index].pixels[destination] = zoneHits[index].pixels[source]
				} : undefined)
				return packed === card ? originals[index] : encode(packed)
			})),
		])
		const selection = data.layers.length ? {
			ids: data.layers.map(layer => layer.id),
			overview: { width: size, height: 1728, pixels: overviewHits },
			previews: previewHits,
			zones: covered,
		} : undefined
		worker.postMessage({ overview: overviewPng, zones, previews, selection }, selection
			? [overviewHits.buffer, ...previewHits.map(hit => hit.pixels.buffer)] : [])
	} catch {
		worker.postMessage(null)
	}
}
