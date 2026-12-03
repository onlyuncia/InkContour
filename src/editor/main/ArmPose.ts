import { MathUtils, Vector3, type BufferGeometry } from 'three'

export const ARM_POSE_FIELDS = [
	{ key: 'elbow', label: 'Elbow bend', min: 0, max: 55 },
	{ key: 'twist', label: 'Forearm rotation', min: -45, max: 45 },
	{ key: 'wrist', label: 'Wrist bend', min: -20, max: 20 },
] as const

export type ArmPose = Record<typeof ARM_POSE_FIELDS[number]['key'], number>
export const NEUTRAL_ARM_POSE: ArmPose = { elbow: 0, twist: 0, wrist: 0 }

function makeElbowBend(joint: Vector3, width: number, angle: number, radius: number) {
	const taper = .18
	const segments = 48
	const step = width / segments
	const startY = joint.y + width / 2
	const yPath = new Float64Array(segments + 1)
	const zPath = new Float64Array(segments + 1)
	const rotationAt = (t: number) => {
		const progress = t < taper ? t * t / (2 * taper)
			: t > 1 - taper ? 1 - taper - (1 - t) ** 2 / (2 * taper)
			: t - taper / 2
		return angle * progress / (1 - taper)
	}
	for (let i = 0; i < segments; i++) {
		const rotation = rotationAt((i + .5) / segments)
		yPath[i + 1] = yPath[i] - step * Math.cos(rotation)
		zPath[i + 1] = zPath[i] + step * Math.sin(rotation)
	}

	return (point: Vector3, baseY: number) => {
		const distance = startY - baseY
		if (!angle || distance <= 0) return
		const t = Math.min(1, distance / width)
		const sample = t * segments
		const index = Math.min(segments - 1, Math.floor(sample))
		const fraction = sample - index
		const rotation = rotationAt(t)
		const sin = Math.sin(rotation), cos = Math.cos(rotation)
		const along = point.y - baseY - Math.max(0, distance - width)
		const radial = point.z - joint.z
		const profile = MathUtils.clamp(radial / Math.max(radius, .001), -1, 1)
		const fold = Math.exp(-((t - .5) ** 2) / .012)
		const inner = MathUtils.smoothstep(profile, .12, .85)
		const outer = MathUtils.smoothstep(-profile, .24, .9)
		const offset = radial - angle * radius * fold * (.045 * inner + .12 * outer)
		point.y = startY + MathUtils.lerp(yPath[index], yPath[index + 1], fraction) + along * cos + offset * sin
		point.z = joint.z + MathUtils.lerp(zPath[index], zPath[index + 1], fraction) - along * sin + offset * cos
	}
}

export function poseArmGeometry(geometry: BufferGeometry, pose: ArmPose, elbow: Vector3, wrist: Vector3): void {
	const angles = {
		elbow: MathUtils.degToRad(pose.elbow),
		twist: MathUtils.degToRad(pose.twist),
		wrist: MathUtils.degToRad(pose.wrist),
	}
	const forearmLength = elbow.y - wrist.y
	const positions = geometry.getAttribute('position')
	// Keep the inner skin clear of the center of curvature at maximum flexion.
	let elbowRadius = 0
	for (let i = 0; i < positions.count; i++) {
		if (Math.abs(positions.getY(i) - elbow.y) > forearmLength * .22) continue
		const z = positions.getZ(i) - elbow.z
		const radius = angles.twist ? Math.hypot(positions.getX(i) - elbow.x, z) : z
		elbowRadius = Math.max(elbowRadius, radius)
	}
	const elbowZone = Math.max(forearmLength * .27, elbowRadius * angles.elbow * 1.55)
	const bendElbow = makeElbowBend(elbow, elbowZone, angles.elbow, elbowRadius)
	const wristZone = forearmLength * .13

	// Each joint bends through an arc. Cross sections rotate with the arc
	// instead of being averaged between two rigid rotations.
	const bend = (point: Vector3, baseY: number, joint: Vector3, width: number, angle: number) => {
		const distance = joint.y + width / 2 - baseY
		if (!angle || distance <= 0) return
		const arc = Math.min(distance, width)
		const rotation = angle * arc / width
		const radius = width / angle
		const sin = Math.sin(rotation), cos = Math.cos(rotation)
		const straightY = width / 2 - arc
		const y = point.y - joint.y - straightY
		const z = point.z - joint.z
		point.y = joint.y + width / 2 - radius * sin + y * cos + z * sin
		point.z = joint.z + radius * (1 - cos) - y * sin + z * cos
	}

	const deform = (point: Vector3) => {
		const baseY = point.y
		bend(point, baseY, wrist, wristZone, angles.wrist)
		if (angles.twist) {
			const blend = MathUtils.clamp((elbow.y - baseY) / forearmLength, 0, 1)
			const angle = angles.twist * blend * blend * (3 - 2 * blend)
			const centerX = MathUtils.lerp(elbow.x, wrist.x, blend)
			const centerZ = MathUtils.lerp(elbow.z, wrist.z, blend)
			const x = point.x - centerX, z = point.z - centerZ
			const sin = Math.sin(angle), cos = Math.cos(angle)
			point.x = centerX + x * cos + z * sin
			point.z = centerZ - x * sin + z * cos
		}
		bendElbow(point, baseY)
		return point
	}

	const normals = geometry.getAttribute('normal')
	const point = new Vector3(), normal = new Vector3(), tangent = new Vector3(), bitangent = new Vector3()
	const a = new Vector3(), b = new Vector3(), transformed = new Vector3()
	const axisX = new Vector3(1, 0, 0), axisY = new Vector3(0, 1, 0)
	for (let i = 0; i < positions.count; i++) {
		point.fromBufferAttribute(positions, i)
		transformed.copy(deform(a.copy(point)))
		positions.setXYZ(i, transformed.x, transformed.y, transformed.z)
		normal.fromBufferAttribute(normals, i)
		tangent.crossVectors(Math.abs(normal.x) < .8 ? axisX : axisY, normal).normalize()
		bitangent.crossVectors(normal, tangent).normalize()
		deform(a.copy(point).addScaledVector(tangent, .0001)).sub(transformed)
		deform(b.copy(point).addScaledVector(bitangent, .0001)).sub(transformed)
		normal.crossVectors(a, b).normalize()
		normals.setXYZ(i, normal.x, normal.y, normal.z)
	}
	positions.needsUpdate = true
	normals.needsUpdate = true
	geometry.deleteAttribute('tangent')
	geometry.computeBoundingBox()
	geometry.computeBoundingSphere()
}
