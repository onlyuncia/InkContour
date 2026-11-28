import { FrontierQueue } from '@/editor/main/FrontierQueue'
import { Box3, BufferGeometry, Float32BufferAttribute, Matrix3, Matrix4, Mesh, Quaternion, Vector2, Vector3 } from 'three'
import type { MeshBVH } from 'three-mesh-bvh'

export type BodyTattooPose = { point: Vector3; orientation: Quaternion; size: Vector2 }

type SkinVertex = { point: Vector3; normal: Vector3; neighbours: Set<number>; faces: number[] }
type SurfaceFrame = { uv: Vector2; tangent: Vector3 }
type ChartVertex = { uv: Vector2; point: Vector3; skinUv: Vector2 }
type ChartFace = [ChartVertex, ChartVertex, ChartVertex]

class SkinChart {
	private readonly vertices: SkinVertex[] = []
	private readonly faces: [number, number, number][] = []
	private readonly skinUvs: Vector2[] = []
	private readonly inverse: Matrix4
	private cached?: { point: Vector3; orientation: Quaternion; reach: number; faces: ChartFace[] }
	private torsoCache?: { point: Vector3; orientation: Quaternion; faces: ChartFace[] }

	constructor(skin: Mesh, private readonly tree: MeshBVH) {
		this.inverse = skin.matrixWorld.clone().invert()
		const normalMatrix = new Matrix3().getNormalMatrix(skin.matrixWorld)
		const geometry = skin.geometry
		const position = geometry.getAttribute('position')
		const normals = geometry.getAttribute('normal')
		const skinUv = geometry.getAttribute('uv')
		const uvByVertex = Array.from({ length: skinUv.count }, (_, index) => new Vector2(skinUv.getX(index), skinUv.getY(index)))
		const point = new Vector3()
		const normal = new Vector3()
		const welded = new Map<string, number>()
		const vertexIds = Array.from({ length: position.count }, (_, i) => {
			point.fromBufferAttribute(position, i)
			const key = [point.x, point.y, point.z].map(value => Math.round(value * 1e6)).join(',')
			const existing = welded.get(key)
			normal.fromBufferAttribute(normals, i).applyNormalMatrix(normalMatrix)
			if (existing !== undefined) {
				this.vertices[existing].normal.add(normal)
				return existing
			}
			const id = this.vertices.length
			welded.set(key, id)
			this.vertices.push({ point: point.clone().applyMatrix4(skin.matrixWorld), normal: normal.clone(), neighbours: new Set(), faces: [] })
			return id
		})
		for (const vertex of this.vertices) vertex.normal.normalize()
		const index = geometry.index
		const count = index?.count ?? position.count
		for (let i = 0; i < count; i += 3) {
			const ids = [0, 1, 2].map(j => vertexIds[index?.getX(i + j) ?? i + j]) as [number, number, number]
			this.faces.push(ids)
			for (let corner = 0; corner < 3; corner++) {
				this.skinUvs.push(uvByVertex[index?.getX(i + corner) ?? i + corner])
			}
			const [a, b, c] = ids
			if (a === b || b === c || c === a) continue
			for (const [from, to] of [[a, b], [b, c], [c, a]]) {
				this.vertices[from].neighbours.add(to)
				this.vertices[to].neighbours.add(from)
				this.vertices[from].faces.push(i / 3)
			}
		}
	}

	public map({ point, orientation, size }: BodyTattooPose): ChartFace[] {
		const reach = Math.ceil((size.length() * .95 + .025) / .075) * .075
		if (this.cached && this.cached.reach >= reach && this.cached.point.equals(point)
			&& this.cached.orientation.equals(orientation)) return this.cached.faces

		const hit = this.tree.closestPointToPoint(point.clone().applyMatrix4(this.inverse))
		if (!hit) return []
		const seedNormal = new Vector3(0, 0, 1).applyQuaternion(orientation)
		const seedTangent = new Vector3(1, 0, 0).applyQuaternion(orientation)
		const distances = new Map<number, number>()
		const parents = new Map<number, number>()
		const frames = new Map<number, SurfaceFrame>()
		const frontier = new FrontierQueue()
		const seed = this.faces[hit.faceIndex]
		if (!seed) return []
		for (const id of seed) {
			const distance = point.distanceTo(this.vertices[id].point)
			distances.set(id, distance)
			frontier.push(id, distance)
		}

		const rotation = new Quaternion()
		const edge = new Vector3()
		const bitangent = new Vector3()
		const offset = new Vector2()
		const faceIds = new Set<number>()
		// Walk edges outward from the contact point. Each step transports the
		// sketch axes with the surface normal, including around skin folds.
		for (let entry = frontier.popMin(); entry; entry = frontier.popMin()) {
			const { vertexIndex: id, distance } = entry
			if (distance !== distances.get(id) || frames.has(id)) continue
			const vertex = this.vertices[id]
			const parent = parents.get(id)
			const previous = parent === undefined ? undefined : this.vertices[parent]
			const previousFrame = parent === undefined ? undefined : frames.get(parent)
			const normal = previous?.normal ?? seedNormal
			const tangent = (previousFrame?.tangent ?? seedTangent).clone()
				.applyQuaternion(rotation.setFromUnitVectors(normal, vertex.normal))
			const uv = new Vector2()
			let weightSum = 0
			const addEstimate = (from: Vector3, axis: Vector3, fromNormal: Vector3, fromUV: Vector2 | undefined, weight: number) => {
				edge.subVectors(vertex.point, from)
				bitangent.crossVectors(fromNormal, axis)
				offset.set(edge.dot(axis), edge.dot(bitangent)).setLength(edge.length())
				if (fromUV) offset.add(fromUV)
				uv.addScaledVector(offset, weight)
				weightSum += weight
			}
			addEstimate(previous?.point ?? point, previousFrame?.tangent ?? seedTangent, normal, previousFrame?.uv, 2)
			for (const neighbour of vertex.neighbours) {
				const frame = frames.get(neighbour)
				const source = this.vertices[neighbour]
				const length = vertex.point.distanceTo(source.point)
				if (frame && neighbour !== parent && parent !== undefined && distances.get(neighbour)! + length <= distance + length * .45) {
					addEstimate(source.point, frame.tangent, source.normal, frame.uv, 1)
				}
				const next = distance + length
				if (next > reach || next >= (distances.get(neighbour) ?? Infinity)) continue
				distances.set(neighbour, next)
				parents.set(neighbour, id)
				frontier.push(neighbour, next)
			}
			frames.set(id, { uv: uv.multiplyScalar(1 / weightSum), tangent })
			for (const face of vertex.faces) faceIds.add(face)
		}

		const lifted = new Map<number, Vector3>()
		const faces: ChartFace[] = []
		for (const id of faceIds) {
			const [a, b, c] = this.faces[id]
			const u = frames.get(a)?.uv, v = frames.get(b)?.uv, w = frames.get(c)?.uv
			if (!u || !v || !w) continue
			const area = (v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x)
			if (area <= 0) continue
			// Discard triangles that bridge the seam where two paths around a
			// limb meet, or whose UVs collapse. The fit check below avoids them.
			const ids = [a, b, c]
			const uvs = [u, v, w]
			if (ids.some((from, i) => {
				const next = (i + 1) % 3
				const worldLength = this.vertices[from].point.distanceTo(this.vertices[ids[next]].point)
				const uvLength = uvs[i].distanceTo(uvs[next])
				return uvLength > worldLength * 2.8 || uvLength < worldLength * .22
			})) continue
			faces.push(ids.map((vertexId, i) => {
				let surfacePoint = lifted.get(vertexId)
				if (!surfacePoint) {
					const vertex = this.vertices[vertexId]
					surfacePoint = vertex.point.clone().addScaledVector(vertex.normal, .00065)
					lifted.set(vertexId, surfacePoint)
				}
				return { uv: uvs[i], point: surfacePoint, skinUv: this.skinUvs[id * 3 + i] }
			}) as ChartFace)
		}

		this.cached = { point: point.clone(), orientation: orientation.clone(), reach, faces }
		return faces
	}

	public mapTorso({ point, orientation }: BodyTattooPose): ChartFace[] {
		// The two standing body assets share the same upright torso coordinates.
		// A single chart around this axis avoids seams where graph paths meet on wide patches.
		const centerZ = .027
		const radiusX = .15
		const radiusZ = .105
		const normal = new Vector3(0, 0, 1).applyQuaternion(orientation)
		const radial = new Vector3(point.x, 0, point.z - centerZ).normalize()
		if (point.y < .98 || point.y > 1.39 || Math.abs(point.x) > .17 || normal.dot(radial) < .55) return []
		if (this.torsoCache?.point.equals(point) && this.torsoCache.orientation.equals(orientation)) return this.torsoCache.faces

		const angle = Math.atan2(point.x / radiusX, (point.z - centerZ) / radiusZ)
		const tangent = new Vector3(radiusX * Math.cos(angle), 0, -radiusZ * Math.sin(angle)).normalize()
		const axis = new Vector3(1, 0, 0).applyQuaternion(orientation)
		const rotation = Math.atan2(axis.y, axis.dot(tangent))
		const cos = Math.cos(rotation), sin = Math.sin(rotation)
		const arcScale = Math.hypot(radiusX * Math.cos(angle), radiusZ * Math.sin(angle))
		const bounds = new Box3(new Vector3(-.275, .813, -.14), new Vector3(.275, 1.52, .22)).applyMatrix4(this.inverse)
		const mappedVertices = new Map<number, Omit<ChartVertex, 'skinUv'>>()
		const mapVertex = (id: number) => {
			const existing = mappedVertices.get(id)
			if (existing) return existing
			const vertex = this.vertices[id]
			const theta = Math.atan2(vertex.point.x / radiusX, (vertex.point.z - centerZ) / radiusZ) - angle
			const horizontal = Math.atan2(Math.sin(theta), Math.cos(theta)) * arcScale
			const vertical = vertex.point.y - point.y
			const mapped = {
				uv: new Vector2(horizontal * cos + vertical * sin, vertical * cos - horizontal * sin),
				point: vertex.point.clone().addScaledVector(vertex.normal, .00065),
			}
			mappedVertices.set(id, mapped)
			return mapped
		}

		const faces: ChartFace[] = []
		this.tree.shapecast({
			intersectsBounds: box => box.intersectsBox(bounds),
			intersectsTriangle: (_, index) => {
				const ids = this.faces[index]
				// Exclude arms, neck and inner faces that turn away from the torso axis.
				if (ids.some(id => {
					const { point: p, normal: n } = this.vertices[id]
					return p.y < .813 || p.y > 1.52 || Math.abs(p.x) > .275
						|| n.x * p.x + n.z * (p.z - centerZ) <= .01
				})) return false
				const face = ids.map((id, corner) => ({ ...mapVertex(id), skinUv: this.skinUvs[index * 3 + corner] })) as ChartFace
				const [a, b, c] = face.map(vertex => vertex.uv)
				const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
				if (area > 0 && a.distanceToSquared(b) < .01 && b.distanceToSquared(c) < .01 && c.distanceToSquared(a) < .01) faces.push(face)
				return false
			},
		})
		this.torsoCache = { point: point.clone(), orientation: orientation.clone(), faces }
		return faces
	}
}

const charts = new WeakMap<Mesh, SkinChart>()
const resizedBodies = new WeakSet<Mesh>()

export function invalidateBodyTattooChart(skin: Mesh, resized: boolean) {
	charts.delete(skin)
	if (resized) resizedBodies.add(skin)
	else resizedBodies.delete(skin)
}

function coversFootprint(faces: ChartFace[], half: Vector2): boolean {
	const segments = 24
	const width = segments + 1
	const covered = new Uint8Array(width * width)
	const worldSamples = new Float32Array(covered.length * 3)
	const dx = half.x * 2 / segments
	const dy = half.y * 2 / segments
	let filled = 0
	for (const [{ uv: a, point: pa }, { uv: b, point: pb }, { uv: c, point: pc }] of faces) {
		const x0 = Math.max(0, Math.ceil((Math.min(a.x, b.x, c.x) + half.x) / dx))
		const x1 = Math.min(segments, Math.floor((Math.max(a.x, b.x, c.x) + half.x) / dx))
		const y0 = Math.max(0, Math.ceil((Math.min(a.y, b.y, c.y) + half.y) / dy))
		const y1 = Math.min(segments, Math.floor((Math.max(a.y, b.y, c.y) + half.y) / dy))
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				const i = y * width + x
				const px = x * dx - half.x
				const py = y * dy - half.y
				const ab = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x)
				const bc = (c.x - b.x) * (py - b.y) - (c.y - b.y) * (px - b.x)
				const ca = (a.x - c.x) * (py - c.y) - (a.y - c.y) * (px - c.x)
				if (Math.min(ab, bc, ca) < -1e-10) continue
				const area = ab + bc + ca
				const wx = (bc * pa.x + ca * pb.x + ab * pc.x) / area
				const wy = (bc * pa.y + ca * pb.y + ab * pc.y) / area
				const wz = (bc * pa.z + ca * pb.z + ab * pc.z) / area
				const sample = i * 3
				if (covered[i]) {
					if (Math.hypot(wx - worldSamples[sample], wy - worldSamples[sample + 1], wz - worldSamples[sample + 2]) > .001) return false
				} else {
					covered[i] = 1
					worldSamples[sample] = wx
					worldSamples[sample + 1] = wy
					worldSamples[sample + 2] = wz
					filled++
				}
			}
		}
	}
	return filled === covered.length
}

function clipEdge(vertices: ChartVertex[], axis: 'x' | 'y', limit: number, sign: number): ChartVertex[] {
	const result: ChartVertex[] = []
	for (let i = 0; i < vertices.length; i++) {
		const a = vertices[i], b = vertices[(i + 1) % vertices.length]
		const da = a.uv[axis] * sign - limit, db = b.uv[axis] * sign - limit
		if (da <= 0) result.push(a)
		if ((da > 0) !== (db > 0)) {
			const fraction = da / (da - db)
			result.push({
				uv: a.uv.clone().lerp(b.uv, fraction), point: a.point.clone().lerp(b.point, fraction),
				skinUv: a.skinUv.clone().lerp(b.skinUv, fraction),
			})
		}
	}
	return result
}

function fitFootprint(faces: ChartFace[], requested: Vector2, minScale = 0): Vector2 | undefined {
	if (!faces.length) return
	const half = requested.clone()
	if (!coversFootprint(faces, half)) {
		let tooLarge = 1
		let fits = Math.max(.88, minScale)
		for (;;) {
			half.copy(requested).multiplyScalar(fits)
			if (Math.min(half.x, half.y) < .004) return
			if (coversFootprint(faces, half)) break
			if (fits <= minScale) return
			tooLarge = fits
			fits = Math.max(fits * .88, minScale)
		}
		for (let i = 0; i < 5; i++) {
			const scale = (fits + tooLarge) / 2
			if (coversFootprint(faces, half.copy(requested).multiplyScalar(scale))) fits = scale
			else tooLarge = scale
		}
		half.copy(requested).multiplyScalar(fits)
	}
	return half
}

export function projectBodyTattoo(skin: Mesh, tree: MeshBVH, pose: BodyTattooPose) {
	let chart = charts.get(skin)
	if (!chart) {
		chart = new SkinChart(skin, tree)
		charts.set(skin, chart)
	}
	const requested = pose.size.clone().multiplyScalar(.5)
	// The preset torso chart uses the original body's radii. Use the actual surface after resizing.
	let faces = resizedBodies.has(skin) ? [] : chart.mapTorso(pose)
	let half = fitFootprint(faces, requested)
	if (!half || half.x < requested.x) {
		const localFaces = chart.map(pose)
		const localHalf = fitFootprint(localFaces, requested, half ? half.x / requested.x : 0)
		if (localHalf && (!half || localHalf.x > half.x)) {
			faces = localFaces
			half = localHalf
		}
	}
	if (!half) return
	const positions: number[] = [], uvs: number[] = [], skinUvs: number[] = []
	for (const face of faces) {
		let clipped: ChartVertex[] = face
		for (const [axis, sign] of [['x', 1], ['x', -1], ['y', 1], ['y', -1]] as const) {
			clipped = clipEdge(clipped, axis, half[axis], sign)
			if (clipped.length < 3) break
		}
		for (let i = 1; i + 1 < clipped.length; i++) {
			for (const { point, uv, skinUv } of [clipped[0], clipped[i], clipped[i + 1]]) {
				positions.push(point.x, point.y, point.z)
				uvs.push(uv.x / (2 * half.x) + .5, uv.y / (2 * half.y) + .5)
				skinUvs.push(skinUv.x, skinUv.y)
			}
		}
	}
	if (!positions.length) return
	return {
		size: half.multiplyScalar(2),
		geometry: new BufferGeometry().setAttribute('position', new Float32BufferAttribute(positions, 3))
			.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
			.setAttribute('skinUv', new Float32BufferAttribute(skinUvs, 2)),
	}
}
