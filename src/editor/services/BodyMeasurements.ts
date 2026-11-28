import { BufferGeometry, MathUtils, Vector3 } from 'three'

export type BodyVariant = 'male' | 'female'

export const BODY_MEASUREMENT_FIELDS = [
	{ key: 'height', label: 'Body height', group: 'Body dimensions', min: 145, max: 195 },
	{ key: 'shoulders', label: 'Shoulder breadth', group: 'Body dimensions', min: 28, max: 55 },
	{ key: 'chest', label: 'Chest circumference', group: 'Body dimensions', min: 65, max: 130 },
	{ key: 'bust', label: 'Bust size', group: 'Body dimensions', min: 75, max: 155 },
	{ key: 'waist', label: 'Waist circumference', group: 'Body dimensions', min: 48, max: 115 },
	{ key: 'hips', label: 'Hip circumference', group: 'Body dimensions', min: 65, max: 125 },
	{ key: 'armLength', label: 'Body arm length', group: 'Arm dimensions', min: 37, max: 72 },
	{ key: 'upperArm', label: 'Upper arm circumference', group: 'Arm dimensions', min: 16, max: 50 },
	{ key: 'forearm', label: 'Forearm circumference', group: 'Arm dimensions', min: 13, max: 42 },
	{ key: 'wrist', label: 'Wrist circumference', group: 'Arm dimensions', min: 10, max: 27 },
] as const

type MeasurementKey = typeof BODY_MEASUREMENT_FIELDS[number]['key']
type LinearMeasurement = Exclude<MeasurementKey, 'bust'>
export const DEFAULT_BUST_SIZE = 100
export type BodyMeasurements = Record<LinearMeasurement, number> & { bust?: number }
export type BodyMeasurementSettings = Partial<Record<BodyVariant, BodyMeasurements>>

export function validBodyMeasurements(value: unknown): value is BodyMeasurements {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const entries = value as Partial<BodyMeasurements>
	return BODY_MEASUREMENT_FIELDS.every(({ key, min, max }) => {
		const n = key === 'bust' && entries.bust === undefined ? DEFAULT_BUST_SIZE : entries[key]
		return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max
	})
}

export function validBodyMeasurementSettings(value: unknown): value is BodyMeasurementSettings {
	return Boolean(value && typeof value === 'object' && !Array.isArray(value)
		&& Object.entries(value).every(([variant, measures]) =>
			(variant === 'male' || variant === 'female') && validBodyMeasurements(measures)))
}

export function sameBodyMeasurements(a: BodyMeasurements, b: BodyMeasurements) {
	return BODY_MEASUREMENT_FIELDS.every(({ key }) => key === 'bust'
		? (a.bust ?? DEFAULT_BUST_SIZE) === (b.bust ?? DEFAULT_BUST_SIZE) : a[key] === b[key])
}

type Section = { center: Vector3; length: number }

const armGuides = {
	male: { shoulder: [.206, 1.324, .016], wrist: [.474, 1.020, .179] },
	female: { shoulder: [.170, 1.319, .018], wrist: [.427, 1.006, .177] },
} as const

const torsoLevels = [.91, 1.08, 1.21] as const
const armSections = [.31, .73, 1] as const
const smooth = (v: number, from: number, to: number) => MathUtils.smoothstep(v, from, to)
const mix = MathUtils.lerp
const cm = (meters: number) => Math.round(meters * 1000) / 10

// The contour blends into the chest wall around the attachment.
function bustInfluence(x: number, y: number, z: number) {
	const contour = ((x - .082) / .069) ** 2 + ((y - 1.225) / (y < 1.225 ? .074 : .083)) ** 2
	const boundary = smooth(x, 0, .071) * (1 - smooth(x, .140, .185))
		* smooth(y, 1.109, 1.177) * (1 - smooth(y, 1.265, 1.348))
	return Math.exp(-.72 * contour) * boundary * smooth(z, .041, .110)
}

const areolaCenter = { x: .102, y: 1.213, z: .159 }
const bustPivot = { x: .076, y: 1.226, z: .088 }

function bustProjection(x: number, y: number, z: number) {
	const lowerTransition = .009 * Math.exp(-(((y - 1.169) / .033) ** 2)) * smooth(x, .055, .119)
	return (z - bustPivot.z) * .47 + .004 + lowerTransition
}
const areolaDepth = bustProjection(areolaCenter.x, areolaCenter.y, areolaCenter.z)

function bustJunctionFill(x: number, y: number, z: number) {
	const inner = .008 * Math.exp(-(((y - 1.209) / .043) ** 2)) * (1 - smooth(x, .020, .060))
	const lower = .006 * Math.exp(-(((x - .094) / .042) ** 2 + ((y - 1.159) / .025) ** 2))
		* smooth(x, .035, .064) * (1 - smooth(x, .130, .164))
	return (inner + lower) * smooth(z, .049, .113) * smooth(y, 1.119, 1.150) * (1 - smooth(y, 1.264, 1.301))
}

function measureSection(geometry: BufferGeometry, origin: Vector3, direction: Vector3, includes: (point: Vector3) => boolean): Section {
	const pos = geometry.getAttribute('position')
	const index = geometry.index
	const count = index?.count ?? pos.count
	const center = new Vector3()
	const vertices = [new Vector3(), new Vector3(), new Vector3()]
	const distances = new Float64Array(3)
	const ends = [new Vector3(), new Vector3()]
	const middle = new Vector3()
	const plane = direction.dot(origin)
	let length = 0
	for (let i = 0; i < count; i += 3) {
		for (let j = 0; j < 3; j++) {
			const v = vertices[j].fromBufferAttribute(pos, index?.getX(i + j) ?? i + j)
			distances[j] = direction.dot(v) - plane
		}
		let hits = 0
		for (let j = 0; j < 3; j++) {
			const next = (j + 1) % 3
			if ((distances[j] > 0) === (distances[next] > 0)) continue
			ends[hits++].lerpVectors(vertices[j], vertices[next], distances[j] / (distances[j] - distances[next]))
		}
		if (hits !== 2) continue
		middle.addVectors(ends[0], ends[1]).multiplyScalar(.5)
		if (!includes(middle)) continue
		const segment = ends[0].distanceTo(ends[1])
		center.addScaledVector(middle, segment)
		length += segment
	}
	if (length <= 0) throw new Error('The body measurement section is empty.')
	return { center: center.multiplyScalar(1 / length), length }
}

export class BodyMeasurementProfile {
	public readonly defaults: BodyMeasurements
	public readonly referencePositions: Float32Array
	private readonly referenceNormals: Float32Array
	private readonly referenceShading: Float32Array
	private readonly welded: Uint32Array
	private readonly weldedCount: number
	private readonly armOrigin: Vector3
	private readonly armAxis: Vector3
	private readonly armLength: number
	private readonly armCenters: Vector3[]
	private readonly floor: number
	private readonly torsoCenters: number[]

	public constructor(private readonly geometry: BufferGeometry, public readonly variant: BodyVariant) {
		geometry.computeBoundingBox()
		const bounds = geometry.boundingBox!
		this.floor = bounds.min.y
		const guide = armGuides[variant]
		this.armOrigin = new Vector3(...guide.shoulder)
		const wrist = new Vector3(...guide.wrist)
		this.armAxis = wrist.clone().sub(this.armOrigin).normalize()
		this.armLength = wrist.distanceTo(this.armOrigin)
		const torso = torsoLevels.map(y => measureSection(geometry, new Vector3(0, y, 0), new Vector3(0, 1, 0), p => Math.abs(p.x) < .196))
		this.torsoCenters = torso.map(s => s.center.z)
		const arm = armSections.map((t, i) => {
			const center = this.armOrigin.clone().addScaledVector(this.armAxis, this.armLength * t)
			const radius = [.116, .097, .053][i]
			return measureSection(geometry, center, this.armAxis, p => p.x > .17 && p.distanceToSquared(center) < radius * radius)
		})
		this.armCenters = arm.map((s, i) => s.center.clone().sub(this.armOrigin).addScaledVector(this.armAxis, -this.armLength * armSections[i]))
		this.defaults = {
			height: cm(bounds.max.y - this.floor),
			shoulders: cm(this.armOrigin.x * 2),
			chest: cm(torso[2].length), waist: cm(torso[1].length), hips: cm(torso[0].length),
			...(variant === 'female' && { bust: DEFAULT_BUST_SIZE }),
			armLength: cm(this.armLength), upperArm: cm(arm[0].length), forearm: cm(arm[1].length), wrist: cm(arm[2].length),
		}
		this.referencePositions = Float32Array.from(geometry.getAttribute('position').array)
		this.referenceNormals = Float32Array.from(geometry.getAttribute('normal').array)
		const unique = new Map<string, number>()
		this.welded = new Uint32Array(this.referencePositions.length / 3)
		for (let i = 0; i < this.welded.length; i++) {
			const key = Array.from(this.referencePositions.subarray(i * 3, i * 3 + 3), v => Math.round(v * 1e6)).join(',')
			let id = unique.get(key)
			if (id === undefined) unique.set(key, id = unique.size)
			this.welded[i] = id
		}
		this.weldedCount = unique.size
		this.referenceShading = this.shading(this.referencePositions)
	}

	public scale(measures: BodyMeasurements) { return measures.height / this.defaults.height }

	public supports(measures: BodyMeasurements) {
		if (!validBodyMeasurements(measures)) return false
		const stature = this.scale(measures)
		return BODY_MEASUREMENT_FIELDS.every(({ key }) => key === 'height' || key === 'bust'
			|| (measures[key] / (this.defaults[key] * stature) >= .71 && measures[key] / (this.defaults[key] * stature) <= 1.34))
	}

	public warp(measures: BodyMeasurements) {
		const base = this.defaults
		const height = this.scale(measures)
		const proportion = (key: LinearMeasurement) => measures[key] / (base[key] * height) - 1
		const hips = proportion('hips'), waist = proportion('waist'), chest = proportion('chest')
		const upper = proportion('upperArm'), forearm = proportion('forearm'), wrist = proportion('wrist')
		const armLengthDelta = measures.armLength / (base.armLength * height) - 1
		const shoulderDelta = (measures.shoulders / height - base.shoulders) / 200
		const bustGrowth = this.variant === 'female' ? (measures.bust ?? DEFAULT_BUST_SIZE) / DEFAULT_BUST_SIZE - 1 : 0
		const areolaGrowth = bustGrowth * bustInfluence(areolaCenter.x, areolaCenter.y, areolaCenter.z)
		const axis = this.armAxis, origin = this.armOrigin, length = this.armLength
		const [a, b, c] = this.armCenters
		const floor = this.floor
		const [hipCenter, waistCenter, chestCenter] = this.torsoCenters
		return (p: Vector3) => {
			const { x, y, z } = p
			const side = x < 0 ? -1 : 1
			const ax = Math.abs(x)
			const dx = ax - origin.x, dy = y - origin.y, dz = z - origin.z
			const s = axis.x * dx + axis.y * dy + axis.z * dz
			const t = s / length
			const arm = smooth(ax, .169, .235) * smooth(t, -.08, .25) * smooth(y, .83, .887)
			const shoulder = Math.max(arm, smooth(ax, .085, .199) * smooth(y, 1.212, 1.282) * (1 - smooth(y, 1.345, 1.458)))
			const torsoInfluence = (1 - arm) * smooth(y, .72, torsoLevels[0]) * (1 - smooth(y, torsoLevels[2], 1.457))
			const abdomen = smooth(y, torsoLevels[0], torsoLevels[1])
			const ribs = smooth(y, torsoLevels[1], torsoLevels[2])
			const torsoScale = (y <= torsoLevels[1] ? mix(hips, waist, abdomen) : mix(waist, chest, ribs)) * torsoInfluence
			let bustWidth = 0, bustHeight = 0, bustDepth = 0
			if (bustGrowth !== 0 && y > 1.109 && y < 1.348 && ax < .185 && z > .041) {
				const growth = bustGrowth * bustInfluence(ax, y, z)
				const u = ax - areolaCenter.x, v = y - areolaCenter.y, w = z - areolaCenter.z
				// Transport the central patch with a nearly isotropic local scale so its UV contour retains its shape.
				const patch = 1 - smooth(u * u + v * v + w * w, .013 ** 2, .035 ** 2)
				const widthScale = mix(.21, .65, smooth(ax, .064, .092))
				bustWidth = mix(growth * (ax - bustPivot.x) * widthScale,
					areolaGrowth * ((areolaCenter.x - bustPivot.x) * .65 + u * .28), patch)
				bustHeight = mix(growth * (y - bustPivot.y) * .51,
					areolaGrowth * ((areolaCenter.y - bustPivot.y) * .51 + v * .28), patch)
				bustDepth = mix(growth * bustProjection(ax, y, z),
					areolaGrowth * (areolaDepth + w * .28), patch)
				// Spread added volume into the chest wall without moving the central patch.
				if (bustGrowth > 0) bustDepth += bustGrowth * (1 - patch) * bustJunctionFill(ax, y, z)
			}
			const center = y <= torsoLevels[1] ? mix(hipCenter, waistCenter, abdomen) : mix(waistCenter, chestCenter, ribs)
			const elbow = smooth(t, armSections[0], armSections[1])
			const lower = smooth(t, armSections[1], armSections[2])
			const armScale = (t <= armSections[1] ? mix(upper, forearm, elbow) : mix(forearm, wrist, lower))
				* arm * (1 - smooth(t, 1, 1.16))
			const first = t <= armSections[1] ? a : b
			const last = t <= armSections[1] ? b : c
			const blend = t <= armSections[1] ? elbow : lower
			const elongation = MathUtils.clamp(s, 0, length) * armLengthDelta * arm
			p.set(
				(x + side * (ax * torsoScale + bustWidth + shoulderDelta * shoulder + axis.x * elongation
					+ (dx - axis.x * s - mix(first.x, last.x, blend)) * armScale)) * height,
				floor + (y - floor + bustHeight + axis.y * elongation + (dy - axis.y * s - mix(first.y, last.y, blend)) * armScale) * height,
				(z + (z - center) * torsoScale + bustDepth + axis.z * elongation + (dz - axis.z * s - mix(first.z, last.z, blend)) * armScale) * height,
			)
			return p
		}
	}

	public apply(measures: BodyMeasurements, geometry = this.geometry) {
		const pos = geometry.getAttribute('position')
		const normal = geometry.getAttribute('normal')
		const positions = pos.array as Float32Array
		const normals = normal.array as Float32Array
		if (sameBodyMeasurements(measures, this.defaults)) {
			positions.set(this.referencePositions)
			normals.set(this.referenceNormals)
		} else {
			const point = new Vector3()
			const transform = this.warp(measures)
			for (let i = 0; i < positions.length; i += 3) transform(point.fromArray(this.referencePositions, i)).toArray(positions, i)
			const shading = this.shading(positions)
			for (let i = 0; i < this.welded.length; i++) {
				const j = this.welded[i] * 3, offset = i * 3
				point.fromArray(this.referenceNormals, offset)
				point.x += shading[j] - this.referenceShading[j]
				point.y += shading[j + 1] - this.referenceShading[j + 1]
				point.z += shading[j + 2] - this.referenceShading[j + 2]
				point.normalize().toArray(normals, offset)
			}
		}
		pos.needsUpdate = true
		normal.needsUpdate = true
		geometry.computeBoundingBox()
		geometry.computeBoundingSphere()
	}

	private shading(positions: Float32Array) {
		const result = new Float32Array(this.weldedCount * 3)
		const index = this.geometry.index
		const a = new Vector3(), b = new Vector3(), c = new Vector3()
		const count = index?.count ?? positions.length / 3
		for (let i = 0; i < count; i += 3) {
			const ia = index?.getX(i) ?? i, ib = index?.getX(i + 1) ?? i + 1, ic = index?.getX(i + 2) ?? i + 2
			a.fromArray(positions, ia * 3)
			b.fromArray(positions, ib * 3).sub(a)
			c.fromArray(positions, ic * 3).sub(a).crossVectors(b, c)
			for (const id of [ia, ib, ic]) {
				const offset = this.welded[id] * 3
				result[offset] += c.x
				result[offset + 1] += c.y
				result[offset + 2] += c.z
			}
		}
		for (let i = 0; i < result.length; i += 3) a.fromArray(result, i).normalize().toArray(result, i)
		return result
	}
}
