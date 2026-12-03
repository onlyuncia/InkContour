import { BufferGeometry, Float32BufferAttribute, Matrix4, Mesh, Vector3 } from 'three'
import type { RegionShape } from '@/editor/polygon/RegionShape'

export const CIRCULAR_WRAP_COLUMNS = 96
export const CIRCULAR_WRAP_MAX_ROWS = 48

/** Closed rings sampled from horizontal sections of the body mesh. */
export function createCircularWrap(flat: Mesh, body: Mesh, shape: RegionShape, seamDegrees: number, surfaceOffset = 0, direction = 1): BufferGeometry | null {
	if (shape.kind !== 'aarect') return null
	const [a, b] = shape.points
	const u0 = Math.min(a.x, b.x), u1 = Math.max(a.x, b.x)
	const v0 = 1 - Math.max(a.y, b.y), v1 = 1 - Math.min(a.y, b.y)
	flat.geometry.computeBoundingBox()
	const box = flat.geometry.boundingBox
	if (!box || u1 <= u0 || v1 <= v0) return null
	const height = (box.max.y - box.min.y) * flat.scale.y
	if (height < 0.01) return null
	flat.updateMatrixWorld(true)
	body.updateMatrixWorld(true)
	const inverse = new Matrix4().copy(flat.matrixWorld).invert()
	const source = body.geometry.getAttribute('position')
	const index = body.geometry.index
	if (!index) return null
	const vertices = Array.from({ length: source.count }, (_, i) => new Vector3().fromBufferAttribute(source, i).applyMatrix4(body.matrixWorld))
	const columns = CIRCULAR_WRAP_COLUMNS, rows = Math.max(6, Math.min(CIRCULAR_WRAP_MAX_ROWS, Math.ceil(height / 0.025)))
	const positions: number[] = [], uvs: number[] = [], triangles: number[] = []
	for (let row = 0; row <= rows; row++) {
		const y = flat.position.y + (row / rows - 0.5) * height
		const contour: [Vector3, Vector3][] = []
		let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
		for (let i = 0; i < index.count; i += 3) {
			const hits: Vector3[] = []
			for (let edge = 0; edge < 3; edge++) {
				const p = vertices[index.getX(i + edge)], q = vertices[index.getX(i + (edge + 1) % 3)]
				if ((p.y > y) === (q.y > y)) continue
				hits.push(p.clone().lerp(q, (y - p.y) / (q.y - p.y)))
			}
			if (hits.length !== 2) continue
			contour.push([hits[0], hits[1]])
			for (const p of hits) {
				minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
				minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z)
			}
		}
		if (!contour.length) return null
		const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2
		const rowStart = positions.length
		for (let column = 0; column < columns; column++) {
			const angle = seamDegrees * Math.PI / 180 + direction * column / columns * Math.PI * 2
			const dx = Math.cos(angle), dz = Math.sin(angle)
			let radius = -Infinity
			for (const [p, q] of contour) {
				const sx = q.x - p.x, sz = q.z - p.z
				const denominator = dx * sz - dz * sx
				if (Math.abs(denominator) < 1e-8) continue
				const px = p.x - cx, pz = p.z - cz
				const t = (px * sz - pz * sx) / denominator
				const segment = (px * dz - pz * dx) / denominator
				if (segment >= 0 && segment <= 1 && t > 0) radius = Math.max(t, radius)
			}
			if (!Number.isFinite(radius)) return null
			const p = new Vector3(cx + dx * (radius + surfaceOffset), y, cz + dz * (radius + surfaceOffset)).applyMatrix4(inverse)
			positions.push(p.x, p.y, p.z)
			uvs.push(u0 + column / columns * (u1 - u0), v0 + row / rows * (v1 - v0))
		}
		positions.push(positions[rowStart], positions[rowStart + 1], positions[rowStart + 2])
		uvs.push(u1, v0 + row / rows * (v1 - v0))
		if (row === 0) continue
		for (let column = 0; column < columns; column++) {
			const lower = (row - 1) * (columns + 1) + column
			const upper = lower + columns + 1
			if (direction > 0) triangles.push(lower, upper, lower + 1, lower + 1, upper, upper + 1)
			else triangles.push(lower, lower + 1, upper, lower + 1, upper + 1, upper)
		}
	}
	const geometry = new BufferGeometry()
	geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
	geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
	geometry.setIndex(triangles)
	geometry.computeVertexNormals()
	return geometry
}
