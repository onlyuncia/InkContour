import { BufferGeometry, Float32BufferAttribute, Mesh, Vector2, Vector3, Vector4 } from 'three'
import { CIRCULAR_WRAP_COLUMNS, CIRCULAR_WRAP_MAX_ROWS } from '@/editor/main/CircularWrap'
import type { CircularProjection } from '@/editor/services/FootprintRasterizer'

/** Recover the sampling rings from the wrapped geometry, including when loading saved projects. */
export function getCircularProjection(patch: Mesh): CircularProjection | null {
	const positions = patch.geometry.getAttribute('position')
	const uv = patch.geometry.getAttribute('uv')
	const stride = CIRCULAR_WRAP_COLUMNS + 1
	if (!positions || !uv || positions.count < stride * 2 || positions.count % stride !== 0 || positions.count / stride > CIRCULAR_WRAP_MAX_ROWS + 1) return null
	patch.updateWorldMatrix(true, false)
	const world = (i: number) => new Vector3().fromBufferAttribute(positions, i).applyMatrix4(patch.matrixWorld)
	const first = world(0)
	const opposite = world(CIRCULAR_WRAP_COLUMNS / 2)
	const axis = new Vector2(first.x - opposite.x, first.z - opposite.z).normalize()
	const quarter = world(CIRCULAR_WRAP_COLUMNS / 4).sub(first)
	const direction = Math.sign(axis.x * quarter.z - axis.y * quarter.x) || 1
	const centers: Vector2[] = []
	for (let i = 0; i < positions.count; i += stride) {
		const start = world(i)
		const quarter = world(i + CIRCULAR_WRAP_COLUMNS / 4)
		const along = (quarter.x - start.x) * axis.x + (quarter.z - start.z) * axis.y
		centers.push(new Vector2(start.x + along * axis.x, start.z + along * axis.y))
	}
	const height = world(positions.count - 1).y - first.y
	if (height <= 0 || !axis.lengthSq()) return null
	return {
		centers, axis, direction, bottom: first.y, height,
		sketchBounds: new Vector4(uv.getX(0), uv.getY(0), uv.getX(stride - 1), uv.getY(uv.count - 1)),
	}
}

/** Rasterize directly in body UV space. World coordinates interpolate inside each body triangle. */
export function buildCircularFootprint(body: Mesh, materialIndex: number, projection: CircularProjection): BufferGeometry | null {
	const { geometry } = body
	const group = geometry.groups.find((item) => item.materialIndex === materialIndex)
	const index = geometry.index
	if (!group || !index) return null
	body.updateWorldMatrix(true, false)
	const positions = geometry.getAttribute('position')
	const uv = geometry.getAttribute('uv')
	const point = new Vector3()
	const worldPositions = new Float32Array(positions.count * 3)
	const bodyUVs = new Float32Array(uv.count * 2)
	for (let i = 0; i < positions.count; i++) {
		point.fromBufferAttribute(positions, i).applyMatrix4(body.matrixWorld).toArray(worldPositions, i * 3)
		bodyUVs[i * 2] = uv.getX(i) - (materialIndex === 0 ? 1 : 0)
		bodyUVs[i * 2 + 1] = uv.getY(i)
	}
	const triangles: number[] = []
	const top = projection.bottom + projection.height
	for (let i = group.start; i < group.start + group.count; i += 3) {
		const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2)
		const ay = worldPositions[a * 3 + 1], by = worldPositions[b * 3 + 1], cy = worldPositions[c * 3 + 1]
		if (Math.max(ay, by, cy) >= projection.bottom && Math.min(ay, by, cy) <= top) triangles.push(a, b, c)
	}
	if (!triangles.length) return null
	const footprint = new BufferGeometry()
	footprint.setAttribute('position', new Float32BufferAttribute(worldPositions, 3))
	footprint.setAttribute('uv', new Float32BufferAttribute(bodyUVs, 2))
	footprint.setIndex(triangles)
	return footprint
}
