import type { MeshSnapshot } from '@/editor/main/MeshSnapshot'
import { BufferGeometry, Matrix4, Mesh, Vector3 } from 'three'

export interface ArmMeasurements {
	length: number
	upperArm: number
	forearm: number
	wrist: number
	palmWidth?: number
	handLength?: number
}

const HAND_DEFAULTS = { palmWidth: 8.5, handLength: 17 }

export const ARM_MEASUREMENT_FIELDS = [
	{ key: 'length', label: 'Sleeve length', min: 25, max: 90 },
	{ key: 'upperArm', label: 'Upper arm circumference', min: 12, max: 65 },
	{ key: 'forearm', label: 'Forearm circumference', min: 10, max: 55 },
	{ key: 'wrist', label: 'Wrist circumference', min: 8, max: 35 },
	{ key: 'palmWidth', label: 'Palm width', min: 5, max: 14 },
	{ key: 'handLength', label: 'Hand length', min: 10, max: 26 },
] as const

export function validArmMeasurements(value: unknown): value is ArmMeasurements {
	if (typeof value !== 'object' || value === null) return false
	const measures = value as Partial<ArmMeasurements>
	return ARM_MEASUREMENT_FIELDS.every(({ key, min, max }) => {
		const n = measures[key]
		if (n === undefined && (key === 'palmWidth' || key === 'handLength')) return true
		return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max
	})
}

export function sameArmMeasurements(a: ArmMeasurements, b: ArmMeasurements): boolean {
	return ARM_MEASUREMENT_FIELDS.every(({ key }) => ({ ...HAND_DEFAULTS, ...a })[key] === ({ ...HAND_DEFAULTS, ...b })[key])
}

// Horizontal sections of the bundled model in its normalized coordinates.
export const WRIST_Y = -0.825
// The joint sits between the inner crease and the olecranon on the normalized scan.
const ELBOW_JOINT_Y = 0.17
const FOREARM_Y = 0.015
const UPPER_ARM_Y = 0.615
const SHOULDER_Y = 1.3
// Guide boundaries between zone landmarks on the bundled model.
export const SLEEVE_MAP_BOUNDARY_HEIGHTS = [
	(UPPER_ARM_Y + FOREARM_Y) / 2,
	WRIST_Y,
]

export const SLEEVE_MAP_LANDMARKS = [
	{ label: 'Upper arm zone', y: UPPER_ARM_Y },
	{ label: 'Forearm zone', y: FOREARM_Y },
	{ label: 'Wrist zone', y: WRIST_Y - 0.1 },
] as const
const REFERENCE_LENGTH_CM = 55
const PROFILE_STEPS = 60

interface Section {
	x: number
	z: number
	perimeter: number
}

function slice(geometry: BufferGeometry, y: number): Section {
	const position = geometry.getAttribute('position')
	const count = geometry.index?.count ?? position.count
	const points = [new Vector3(), new Vector3(), new Vector3()]
	let perimeter = 0
	let centerX = 0
	let centerZ = 0
	for (let i = 0; i < count; i += 3) {
		for (let n = 0; n < 3; n++) points[n].fromBufferAttribute(position, geometry.index?.getX(i + n) ?? i + n)
		const intersections: { x: number; z: number }[] = []
		for (let n = 0; n < 3; n++) {
			const a = points[n], b = points[(n + 1) % 3]
			if ((a.y > y) === (b.y > y)) continue
			const t = (y - a.y) / (b.y - a.y)
			intersections.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })
		}
		if (intersections.length !== 2) continue
		const [a, b] = intersections
		const length = Math.hypot(a.x - b.x, a.z - b.z)
		perimeter += length
		centerX += (a.x + b.x) * 0.5 * length
		centerZ += (a.z + b.z) * 0.5 * length
	}
	if (perimeter === 0) throw new Error('Arm measurement section is empty.')
	return { x: centerX / perimeter, z: centerZ / perimeter, perimeter }
}

export class ArmMeasurementProfile {
	private readonly positions: Float32Array
	private readonly normals: Float32Array
	private readonly minY: number
	private readonly maxY: number
	private readonly profile: Section[]
	public readonly defaults: ArmMeasurements
	public readonly cmPerUnit: number

	public constructor(private readonly geometry: BufferGeometry) {
		this.positions = Float32Array.from(geometry.getAttribute('position').array)
		this.normals = Float32Array.from(geometry.getAttribute('normal').array)
		geometry.computeBoundingBox()
		const bounds = geometry.boundingBox!
		this.minY = bounds.min.y + 0.001
		this.maxY = bounds.max.y - 0.001
		this.profile = Array.from({ length: PROFILE_STEPS + 1 }, (_, i) =>
			slice(geometry, this.minY + (this.maxY - this.minY) * i / PROFILE_STEPS))
		let length = 0
		let previous = this.centerAt(WRIST_Y)
		for (let i = 1; i <= PROFILE_STEPS; i++) {
			const y = WRIST_Y + (SHOULDER_Y - WRIST_Y) * i / PROFILE_STEPS
			const next = this.centerAt(y)
			length += Math.hypot(next.x - previous.x, (SHOULDER_Y - WRIST_Y) / PROFILE_STEPS, next.z - previous.z)
			previous = next
		}
		const cmPerUnit = REFERENCE_LENGTH_CM / length
		this.cmPerUnit = cmPerUnit
		const perimeter = (y: number) => Math.round(slice(geometry, y).perimeter * cmPerUnit * 10) / 10
		this.defaults = {
			length: REFERENCE_LENGTH_CM,
			upperArm: perimeter(UPPER_ARM_Y),
			forearm: perimeter(FOREARM_Y),
			wrist: perimeter(WRIST_Y),
			...HAND_DEFAULTS,
		}
	}

	private palmScale(y: number, measures: ArmMeasurements): number {
		const t = Math.max(0, Math.min(1, (WRIST_Y - y) / 0.18))
		return 1 + ((measures.palmWidth ?? HAND_DEFAULTS.palmWidth) / HAND_DEFAULTS.palmWidth - 1) * t * t * (3 - 2 * t)
	}

	private centerAt(y: number): { x: number; z: number } {
		const index = Math.max(0, Math.min(PROFILE_STEPS, (y - this.minY) / (this.maxY - this.minY) * PROFILE_STEPS))
		const low = Math.min(PROFILE_STEPS - 1, Math.floor(index))
		const t = index - low
		const a = this.profile[low], b = this.profile[low + 1]
		return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }
	}

	private radialScale(y: number, measures: ArmMeasurements, legacy = false): number {
		const wrist = measures.wrist / this.defaults.wrist
		const forearm = measures.forearm / this.defaults.forearm
		const upper = measures.upperArm / this.defaults.upperArm
		const smooth = (t: number) => {
			const clamped = Math.max(0, Math.min(1, t))
			return clamped * clamped * (3 - 2 * clamped)
		}
		if (!legacy && y < WRIST_Y) return 1 + (wrist - 1) * smooth((y - (WRIST_Y - 0.18)) / 0.18)
		return y <= FOREARM_Y
			? wrist + (forearm - wrist) * smooth((y - WRIST_Y) / (FOREARM_Y - WRIST_Y))
			: forearm + (upper - forearm) * smooth((y - FOREARM_Y) / (UPPER_ARM_Y - FOREARM_Y))
	}

	public poseJoints(measures: ArmMeasurements) {
		const jointAt = (height: number) => {
			const { x, z } = this.centerAt(height)
			return this.mapPoint(new Vector3(x, height, z), this.defaults, measures)
		}
		return { elbow: jointAt(ELBOW_JOINT_Y), wrist: jointAt(WRIST_Y) }
	}

	public mapPoint(point: Vector3, from: ArmMeasurements, to: ArmMeasurements, legacy = false): Vector3 {
		const oldLength = from.length / this.defaults.length
		const newLength = to.length / this.defaults.length
		const oldHand = (from.handLength ?? HAND_DEFAULTS.handLength) / HAND_DEFAULTS.handLength
		const newHand = (to.handLength ?? HAND_DEFAULTS.handLength) / HAND_DEFAULTS.handLength
		const y = !legacy && point.y < WRIST_Y * oldLength ? WRIST_Y + (point.y - WRIST_Y * oldLength) / oldHand : point.y / oldLength
		const center = this.centerAt(y)
		const anchor = this.centerAt(Math.max(y, WRIST_Y))
		const oldAnchor = legacy ? center : anchor
		const radial = this.radialScale(y, to) / this.radialScale(y, from, legacy)
		const oldPalm = legacy ? 1 : this.palmScale(y, from)
		const newPalm = this.palmScale(y, to)
		const oldZShift = oldAnchor.z * (oldLength - 1)
		const newZShift = anchor.z * (newLength - 1)
		// Preserve a single transverse axis across the palm and all fingers.
		const palmCenter = y < WRIST_Y ? this.centerAt(WRIST_Y).z : center.z
		const unscaledZ = palmCenter + (point.z - oldZShift - palmCenter) / oldPalm
		const wristAdjustedZ = center.z + (unscaledZ - center.z) * radial
		return point.set(
			center.x + anchor.x * (newLength - 1) + (point.x - center.x - oldAnchor.x * (oldLength - 1)) * radial,
			y < WRIST_Y ? WRIST_Y * newLength + (y - WRIST_Y) * newHand : y * newLength,
			newZShift + palmCenter + (wristAdjustedZ - palmCenter) * newPalm,
		)
	}

	public applyBody(measures: ArmMeasurements, geometry = this.geometry): void {
		const position = geometry.getAttribute('position')
		const normal = geometry.getAttribute('normal')
		const point = new Vector3(), above = new Vector3(), below = new Vector3(), direction = new Vector3()
		const length = measures.length / this.defaults.length
		const delta = 0.0001
		for (let i = 0; i < position.count; i++) {
			point.fromArray(this.positions, i * 3)
			const { x, y, z } = point
			this.mapPoint(point, this.defaults, measures)
			position.setXYZ(i, point.x, point.y, point.z)
			this.mapPoint(above.set(x, y + delta, z), this.defaults, measures)
			this.mapPoint(below.set(x, y - delta, z), this.defaults, measures)
			const radial = this.radialScale(y, measures)
			direction.fromArray(this.normals, i * 3)
			const nx = direction.x / radial, nz = direction.z / (radial * this.palmScale(y, measures))
			const ny = (direction.y - nx * (above.x - below.x) / (2 * delta) - nz * (above.z - below.z) / (2 * delta)) /
				(y < WRIST_Y ? (measures.handLength ?? HAND_DEFAULTS.handLength) / HAND_DEFAULTS.handLength : length)
			direction.set(nx, ny, nz).normalize()
			normal.setXYZ(i, direction.x, direction.y, direction.z)
		}
		position.needsUpdate = true
		normal.needsUpdate = true
		geometry.computeBoundingBox()
		geometry.computeBoundingSphere()
	}

	public movePiece(mesh: Mesh, flat: MeshSnapshot | undefined, from: ArmMeasurements, to: ArmMeasurements, legacy = false, mirrored = false): void {
		const map = (point: Vector3) => {
			if (mirrored) point.x *= -1
			this.mapPoint(point, from, to, legacy)
			if (mirrored) point.x *= -1
			return point
		}
		if (!flat) {
			this.moveFlatPose(mesh, map)
			mesh.updateMatrixWorld(true)
			return
		}
		const oldMatrix = new Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
		map(mesh.position)
		mesh.updateMatrixWorld(true)

		this.moveFlatPose(flat, map)
		const inverse = mesh.matrixWorld.clone().invert()
		const position = mesh.geometry.getAttribute('position')
		const point = new Vector3()
		for (let i = 0; i < position.count; i++) {
			point.fromBufferAttribute(position, i).applyMatrix4(oldMatrix)
			map(point).applyMatrix4(inverse)
			position.setXYZ(i, point.x, point.y, point.z)
		}
		position.needsUpdate = true
		mesh.geometry.computeVertexNormals()
		mesh.geometry.computeBoundingBox()
		mesh.geometry.computeBoundingSphere()
	}

	private moveFlatPose(pose: Pick<MeshSnapshot, 'position' | 'quaternion' | 'scale'>, map: (point: Vector3) => Vector3): void {
		const delta = 0.0001
		const tangent = (axis: Vector3) => {
			axis.applyQuaternion(pose.quaternion)
			const a = map(pose.position.clone().addScaledVector(axis, delta))
			const b = map(pose.position.clone().addScaledVector(axis, -delta))
			return a.sub(b).multiplyScalar(1 / (2 * delta))
		}
		const right = tangent(new Vector3(1, 0, 0))
		const up = tangent(new Vector3(0, 1, 0))
		pose.scale.x *= right.length()
		right.normalize()
		const normal = new Vector3().crossVectors(right, up).normalize()
		const orthogonalUp = new Vector3().crossVectors(normal, right)
		pose.scale.y *= up.dot(orthogonalUp)
		pose.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(right, orthogonalUp, normal))
		map(pose.position)
	}
}
