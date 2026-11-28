import { EDITOR_CONSTANTS } from '@/editor/constants'
import { PerspectiveCamera, Vector3 } from 'three'

export const SELECT_MARKER_DIAMETER = .06

/**
 * World-space scale factor that keeps an object's on-screen size constant
 * across camera distance. For a perspective camera, apparent size is
 * inversely proportional to distance, so scaling an object's world size
 * linearly WITH distance exactly cancels that out. Returns 1 at
 * `referenceDistance` (where the object's authored geometry size is
 * "correct"), smaller when closer to the camera, bigger when farther.
 */
export function computeScreenSpaceScale(camera: PerspectiveCamera, worldPosition: Vector3, referenceDistance: number): number {
	return camera.position.distanceTo(worldPosition) / referenceDistance
}

/** Scale a full-screen overlay to the size it has in the reference arm's standard framing. */
export function computeProjectedWidgetScale(camera: PerspectiveCamera, point: Vector3): number {
	const matrix = camera.matrixWorldInverse.elements
	const depth = -(matrix[2] * point.x + matrix[6] * point.y + matrix[10] * point.z + matrix[14])
	const referenceProjection = .82 / Math.tan(EDITOR_CONSTANTS.CAMERA_FOV * Math.PI / 360)
	return depth * referenceProjection / (EDITOR_CONSTANTS.WIDGET_REFERENCE_DISTANCE * camera.projectionMatrix.elements[5])
}
