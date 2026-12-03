import { imageUrl, loadMesh, type ProjectFile } from '@/editor/main/ProjectFile'
import { RegionMeshFactory } from '@/editor/main/RegionMeshFactory'
import type { Editor } from '@/editor/main/Editor'
import { Box3, DirectionalLight, Group, Light, MeshPhysicalMaterial, TextureLoader } from 'three'

export interface VariantScene {
	group: Group
	bounds: Box3
	dispose(): void
}

export async function makeArmComparison(editor: Editor, file: ProjectFile): Promise<VariantScene> {
	const group = new Group()
	const original = editor.previewMesh
	const arm = original.mesh.clone()
	arm.scale.x = file.model?.armSide === 'right' ? -1 : 1
	arm.geometry = editor.controller.makeArmGeometry(file.armMeasurements ?? null)
	const materials = [arm.material].flat().map(material => material.clone())
	for (const [index, material] of materials.entries()) {
		if (material instanceof MeshPhysicalMaterial) {
			material.map = index === 0 ? original.originalHandTexture : original.originalEditableTexture
		}
	}
	arm.material = Array.isArray(arm.material) ? materials : materials[0]
	const lights = editor.lightsGroup.clone(false)
	for (const source of editor.lightsGroup.children) {
		if (!(source instanceof Light)) continue
		const light = source.clone()
		if (light instanceof DirectionalLight) lights.add(light.target)
		lights.add(light)
	}
	group.add(arm, lights)
	const loader = new TextureLoader()
	const layers: ReturnType<typeof RegionMeshFactory.createMeshFromGeometry>[] = []
	const dispose = () => {
		group.removeFromParent()
		arm.geometry.dispose()
		for (const light of lights.children) if (light instanceof DirectionalLight) light.dispose()
		for (const material of materials) material.dispose()
		for (const layer of layers) {
			layer.geometry.dispose()
			layer.material.map?.dispose()
			layer.material.dispose()
		}
	}
	try {
		for (const piece of file.pieces) {
			if (!piece.flat || piece.visible === false) continue
			const texture = await loader.loadAsync(imageUrl(piece.image))
			const snapshot = loadMesh(piece.mesh)
			const layer = RegionMeshFactory.createMeshFromGeometry(snapshot.geometry, texture)
			layers.push(layer)
			RegionMeshFactory.setContrast(layer, piece.contrast)
			RegionMeshFactory.setOpacity(layer, piece.opacity ?? 1)
			layer.material.depthWrite = false
			layer.material.depthTest = true
			layer.position.copy(snapshot.position)
			layer.quaternion.copy(snapshot.quaternion)
			layer.scale.copy(snapshot.scale)
			layer.renderOrder += layers.length * .001
			group.add(layer)
		}
		group.visible = false
		editor.previewScene.add(group)
		return { group, bounds: new Box3().setFromObject(arm), dispose }
	} catch (error) {
		dispose()
		throw error
	}
}
