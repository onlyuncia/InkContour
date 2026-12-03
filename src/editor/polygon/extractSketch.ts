const MAX_SIDE = 2048
const MIN_COMPONENT_PIXELS = 8
const MIN_COMPONENT_FRACTION = 0.0025

/** Extracts the drawing, including disconnected strokes, from a scan on light, even paper. */
export async function extractSketch(url: string): Promise<string> {
	const image = new Image()
	image.src = url
	await image.decode()

	const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight))
	const canvas = document.createElement('canvas')
	const width = canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
	const height = canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
	const ctx = canvas.getContext('2d')!
	ctx.drawImage(image, 0, 0, width, height)
	const pixels = ctx.getImageData(0, 0, width, height)
	const { data } = pixels
	const luminance = (offset: number) => 0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2]
	const border: number[] = []
	const sample = (x: number, y: number) => {
		const offset = (y * width + x) * 4
		if (data[offset + 3] >= 240) border.push(luminance(offset))
	}
	for (let x = 0; x < width; x++) {
		sample(x, 0)
		sample(x, height - 1)
	}
	for (let y = 0; y < height; y++) {
		sample(0, y)
		sample(width - 1, y)
	}
	border.sort((a, b) => a - b)
	const paper = border[Math.floor(border.length / 2)] ?? 255
	const transparent = border.length < width + height
	if (!transparent && paper < 130) throw new Error('Auto-select works best with a dark sketch on light paper.')

	const mask = new Uint8Array(width * height)
	for (let i = 0; i < mask.length; i++) {
		const offset = i * 4
		mask[i] = Number(data[offset + 3] > 100 && (transparent || paper - luminance(offset) > 27))
	}
	const queue = new Int32Array(mask.length)
	const components: { first: number; end: number; left: number; top: number; right: number; bottom: number }[] = []
	let end = 0
	let largest = 0
	for (let start = 0; start < mask.length; start++) {
		if (!mask[start]) continue
		const first = end
		const add = (index: number) => {
			if (mask[index]) {
				mask[index] = 0
				queue[end++] = index
			}
		}
		add(start)
		let left = width, top = height, right = 0, bottom = 0
		for (let head = first; head < end; head++) {
			const index = queue[head], x = index % width, y = Math.floor(index / width)
			left = Math.min(left, x)
			top = Math.min(top, y)
			right = Math.max(right, x)
			bottom = Math.max(bottom, y)
			for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
				for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) add(ny * width + nx)
			}
		}
		const size = end - first
		if (size >= MIN_COMPONENT_PIXELS) {
			components.push({ first, end, left, top, right, bottom })
			largest = Math.max(largest, size)
		}
	}
	if (!largest) throw new Error('No distinct sketch found. Try selecting an area manually.')

	const minSize = Math.max(MIN_COMPONENT_PIXELS, largest * MIN_COMPONENT_FRACTION)
	let left = width, top = height, right = 0, bottom = 0
	for (const component of components) {
		if (component.end - component.first < minSize) continue
		left = Math.min(left, component.left)
		top = Math.min(top, component.top)
		right = Math.max(right, component.right)
		bottom = Math.max(bottom, component.bottom)
		if (!transparent) {
			for (let i = component.first; i < component.end; i++) mask[queue[i]] = 1
		}
	}

	// Trace the exterior of the retained strokes. Bright pixels enclosed by them are
	// part of the drawing, for example white engraving lines inside a wing.
	const padding = Math.max(2, Math.round(Math.max(right - left, bottom - top) * 0.035))
	const x = Math.max(0, left - padding), y = Math.max(0, top - padding)
	const cropWidth = Math.min(width, right + padding + 1) - x
	const cropHeight = Math.min(height, bottom + padding + 1) - y
	if (!transparent) {
		let tail = 0
		const visit = (index: number) => {
			if (mask[index] === 0) {
				mask[index] = 2
				queue[tail++] = index
			}
		}
		for (let col = 0; col < width; col++) {
			visit(col)
			visit((height - 1) * width + col)
		}
		for (let row = 0; row < height; row++) {
			visit(row * width)
			visit(row * width + width - 1)
		}
		for (let head = 0; head < tail; head++) {
			const index = queue[head]
			const col = index % width
			if (col > 0) visit(index - 1)
			if (col < width - 1) visit(index + 1)
			if (index >= width) visit(index - width)
			if (index < mask.length - width) visit(index + width)
		}
		for (let row = y; row < y + cropHeight; row++) {
			for (let col = x; col < x + cropWidth; col++) {
				const index = row * width + col
				if (mask[index] !== 2) continue
				const touchesSubject =
					(col > 0 && mask[index - 1] !== 2) ||
					(col < width - 1 && mask[index + 1] !== 2) ||
					(row > 0 && mask[index - width] !== 2) ||
					(row < height - 1 && mask[index + width] !== 2)
				const offset = index * 4
				const strength = touchesSubject ? Math.max(0, Math.min(1, (paper - luminance(offset) - 12) / 30)) : 0
				data[offset + 3] *= strength
			}
		}
	}
	const result = document.createElement('canvas')
	result.width = cropWidth
	result.height = cropHeight
	result.getContext('2d')!.putImageData(pixels, -x, -y)
	return result.toDataURL('image/png')
}
