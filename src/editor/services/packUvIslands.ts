type UvIsland = { id: number; left: number; top: number; width: number; height: number }

export function packUvIslands(card: OffscreenCanvas, onPixel?: (source: number, destination: number, width: number, height: number) => void): OffscreenCanvas {
	const { width, height } = card
	const source = card.getContext('2d')!.getImageData(0, 0, width, height)
	const labels = new Int32Array(width * height)
	const queue = new Int32Array(labels.length)
	const islands: UvIsland[] = []

	for (let seed = 0; seed < labels.length; seed++) {
		if (labels[seed] || !source.data[seed * 4 + 3]) continue
		const id = islands.length + 1
		let left = width, top = height, right = 0, bottom = 0
		let count = 1
		queue[0] = seed
		labels[seed] = id
		for (let i = 0; i < count; i++) {
			const index = queue[i]
			const x = index % width
			const y = Math.floor(index / width)
			left = Math.min(left, x)
			top = Math.min(top, y)
			right = Math.max(right, x)
			bottom = Math.max(bottom, y)
			for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
				for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
					const neighbor = ny * width + nx
					if (labels[neighbor] || !source.data[neighbor * 4 + 3]) continue
					labels[neighbor] = id
					queue[count++] = neighbor
				}
			}
		}
		islands.push({ id, left, top, width: right - left + 1, height: bottom - top + 1 })
	}
	if (islands.length < 2) return card

	const gap = 8
	const area = islands.reduce((sum, island) => sum + (island.width + gap) * (island.height + gap), 0)
	const rowWidth = Math.max(Math.ceil(Math.sqrt(area) * 1.3), ...islands.map(island => island.width + gap))
	const rows: { y: number; height: number; used: number }[] = []
	let usedWidth = 0
	let usedHeight = 0
	const placed = islands.sort((a, b) => b.height - a.height || b.width - a.width).map(island => {
		let row = rows.find(row => row.used + island.width <= rowWidth)
		if (!row) {
			row = { y: usedHeight, height: island.height, used: 0 }
			rows.push(row)
			usedHeight += row.height + gap
		}
		const placement = { ...island, x: row.used, y: row.y }
		row.used += island.width + gap
		usedWidth = Math.max(usedWidth, row.used - gap)
		return placement
	})
	const packed = new OffscreenCanvas(usedWidth, usedHeight - gap)
	const context = packed.getContext('2d')!
	const result = context.createImageData(packed.width, packed.height)
	const sourcePixels = new Uint32Array(source.data.buffer, source.data.byteOffset, width * height)
	const packedPixels = new Uint32Array(result.data.buffer, result.data.byteOffset, packed.width * packed.height)
	for (const island of placed) {
		for (let y = 0; y < island.height; y++) {
			for (let x = 0; x < island.width; x++) {
				const src = (island.top + y) * width + island.left + x
				if (labels[src] !== island.id) continue
				const dst = (island.y + y) * packed.width + island.x + x
				packedPixels[dst] = sourcePixels[src]
				onPixel?.(src, dst, packed.width, packed.height)
			}
		}
	}
	context.putImageData(result, 0, 0)
	return packed
}
