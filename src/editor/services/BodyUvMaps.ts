import { MeshStandardMaterial, type Mesh } from 'three'

export const bodyUvZones = ['Head and neck', 'Torso', 'Right arm', 'Left arm', 'Right leg', 'Left leg'] as const
export type BodyUvHitMap = { width: number; height: number; pixels: Uint16Array<ArrayBuffer> }
export type BodyUvMaps = {
	overview: Blob
	zones: Blob[]
	previews: Blob[]
	selection?: { ids: string[]; overview: BodyUvHitMap; previews: BodyUvHitMap[]; zones: number[][] }
}
export type BodyUvLayer = {
	id: string
	image: ImageBitmapSource
	skinUvs: Float32Array
	sketchUvs: Float32Array
	flipY: boolean
	opacity: number
	contrast: number
}
export type BodyUvInput = {
	image: ImageBitmap
	positions: Float32Array
	uvs: Float32Array
	indices: Uint32Array
	flipY: boolean
	layers: (Omit<BodyUvLayer, 'image'> & { image: ImageBitmap })[]
}

const cache = new WeakMap<Mesh, WeakMap<readonly BodyUvLayer[], Promise<BodyUvMaps>>>()
const referencePositions = new WeakMap<Mesh, Float32Array>()
export const emptyBodyUvLayers: readonly BodyUvLayer[] = []

export function setBodyUvReferencePositions(skin: Mesh, positions: Float32Array) {
	referencePositions.set(skin, positions)
}

async function buildMaps(skin: Mesh, layers: readonly BodyUvLayer[]): Promise<BodyUvMaps> {
	const texture = skin.material instanceof MeshStandardMaterial ? skin.material.map : null
	const positions = skin.geometry.getAttribute('position')
	const uvs = skin.geometry.getAttribute('uv')
	if (!texture?.image || !positions || !uvs) throw new Error('The body UV data is unavailable')

	// Copy attributes so the renderer retains ownership of its buffers.
	const positionData = new Float32Array(positions.count * 2)
	const rest = referencePositions.get(skin)
	const uvData = new Float32Array(uvs.count * 2)
	for (let i = 0; i < positions.count; i++) {
		positionData[i * 2] = rest ? rest[i * 3] : positions.getX(i)
		positionData[i * 2 + 1] = rest ? rest[i * 3 + 1] : positions.getY(i)
		uvData[i * 2] = uvs.getX(i)
		uvData[i * 2 + 1] = uvs.getY(i)
	}
	const index = skin.geometry.index
	const indices = Uint32Array.from({ length: index?.count ?? positions.count }, (_, i) => index?.getX(i) ?? i)
	const worker = new Worker(new URL('./BodyUvMaps.worker.ts', import.meta.url), { type: 'module' })
	const bitmaps: ImageBitmap[] = []
	try {
		const image = await createImageBitmap(texture.image as ImageBitmapSource)
		bitmaps.push(image)
		const input: BodyUvInput = { image, positions: positionData, uvs: uvData, indices, flipY: texture.flipY, layers: [] }
		const transfers: Transferable[] = [image, positionData.buffer, uvData.buffer, indices.buffer]
		for (const layer of layers) {
			const bitmap = await createImageBitmap(layer.image)
			bitmaps.push(bitmap)
			const skinUvs = layer.skinUvs.slice()
			const sketchUvs = layer.sketchUvs.slice()
			input.layers.push({ ...layer, image: bitmap, skinUvs, sketchUvs })
			transfers.push(bitmap, skinUvs.buffer, sketchUvs.buffer)
		}
		return await new Promise((resolve, reject) => {
			worker.onmessage = ({ data }: MessageEvent<BodyUvMaps | null>) => {
				if (data) resolve(data)
				else reject(new Error('Could not encode the body UV map'))
			}
			worker.onerror = event => reject(new Error(event.message || 'Could not build the body UV map'))
			worker.onmessageerror = () => reject(new Error('Could not read the body UV map'))
			worker.postMessage(input, transfers)
		})
	} finally {
		worker.terminate()
		for (const bitmap of bitmaps) bitmap.close()
	}
}

export function createBodyUvMaps(skin: Mesh, layers: readonly BodyUvLayer[] = emptyBodyUvLayers): Promise<BodyUvMaps> {
	let modelCache = cache.get(skin)
	if (!modelCache) {
		modelCache = new WeakMap()
		cache.set(skin, modelCache)
	}
	const existing = modelCache.get(layers)
	if (existing) return existing
	const maps = buildMaps(skin, layers).catch(error => {
		modelCache.delete(layers)
		throw error
	})
	modelCache.set(layers, maps)
	return maps
}

