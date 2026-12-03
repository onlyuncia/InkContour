import { type Mesh } from 'three'
import type { MeshSnapshot } from './MeshSnapshot'

export function mirrorArmPlacement(placement: Mesh | MeshSnapshot): void {
	const { geometry, position, quaternion } = placement
	position.x *= -1
	quaternion.y *= -1
	quaternion.z *= -1

	const vertices = geometry.getAttribute('position')
	const normals = geometry.getAttribute('normal')
	for (let i = 0; i < vertices.count; i++) {
		vertices.setX(i, -vertices.getX(i))
		if (normals) normals.setX(i, -normals.getX(i))
	}
	vertices.needsUpdate = true
	if (normals) normals.needsUpdate = true

	const index = geometry.getIndex()
	if (index) {
		for (let i = 0; i < index.count; i += 3) {
			const second = index.getX(i + 1)
			index.setX(i + 1, index.getX(i + 2))
			index.setX(i + 2, second)
		}
		index.needsUpdate = true
	} else {
		geometry.setIndex(Array.from({ length: vertices.count }, (_, i) => i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1))
	}
	geometry.computeBoundingBox()
	geometry.computeBoundingSphere()
	if ('updateMatrixWorld' in placement) placement.updateMatrixWorld(true)
}
