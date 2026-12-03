import type { Editor } from '@/editor/main/Editor'
import { getCircularProjection } from './CircularBake'
import { createCircularWrap } from '@/editor/main/CircularWrap'
import { applyMeshSnapshot, snapshotMesh, type MeshSnapshot } from '@/editor/main/MeshSnapshot'
import type { Piece } from '@/editor/main/PlacedMeshList'
import { PlacedMeshWrapper } from '@/editor/main/PlacedMeshWrapper'
import { MathUtils, Mesh, Quaternion, Vector2, Vector3 } from 'three'

interface SurfacePoint {
	position: Vector3
	normal: Vector3
}

function cloneSnapshot(snapshot: MeshSnapshot): MeshSnapshot {
	return {
		geometry: snapshot.geometry.clone(), position: snapshot.position.clone(),
		quaternion: snapshot.quaternion.clone(), scale: snapshot.scale.clone(),
	}
}

/** Leaves the project untouched until a valid map gesture is committed. */
export class MapPieceTransform {
	private ghost: Mesh | null = null
	private flatPreview: Mesh | null = null
	private readonly startingFlat: MeshSnapshot
	private readonly seam: number

	public constructor(private readonly editor: Editor, private readonly piece: Piece) {
		this.startingFlat = cloneSnapshot(piece.flatBackup!)
		this.seam = piece.circular ? editor.controller.getCircularSeamAngle(piece) : 0
	}

	public preview(surface: SurfacePoint | null, radians: number, scale?: Vector2): boolean {
		this.clearPreview()
		const flat = this.startingFlat
		const candidate = new Mesh(flat.geometry, this.piece.mesh.material)
		candidate.position.copy(surface?.position ?? flat.position)
		candidate.quaternion.copy(flat.quaternion)
		if (surface) {
			const originalNormal = new Vector3(0, 0, 1).applyQuaternion(flat.quaternion)
			candidate.quaternion.premultiply(new Quaternion().setFromUnitVectors(originalNormal, surface.normal))
		}
		if (!this.piece.circular) candidate.rotateZ(radians)
		candidate.scale.copy(flat.scale)
		if (scale) {
			candidate.scale.x = scale.x
			candidate.scale.y = scale.y
		}
		const body = this.editor.previewMesh.mesh
		const wrapped = this.piece.circular
			? createCircularWrap(candidate, body, this.piece.sourceShape, this.seam + MathUtils.radToDeg(radians), 0, getCircularProjection(this.piece.mesh)?.direction)
			: this.previewWrapped(candidate, body)
		if (!wrapped) return false
		const ghost = new Mesh(wrapped, this.piece.mesh.material)
		ghost.name = 'MapPlacementPreview'
		ghost.position.copy(candidate.position)
		ghost.quaternion.copy(candidate.quaternion)
		ghost.scale.copy(candidate.scale)
		ghost.renderOrder = this.piece.mesh.renderOrder + 1
		this.flatPreview = candidate
		this.ghost = ghost
		this.editor.previewScene.add(ghost)
		return true
	}

	private previewWrapped(candidate: Mesh, body: Mesh) {
		const result = PlacedMeshWrapper.preview(candidate, body)
		if (result?.success) return result.geometry
		result?.geometry.dispose()
		return null
	}

	public finish(commit: boolean): boolean {
		const changed = commit && this.ghost && this.flatPreview
		if (changed && this.ghost && this.flatPreview) {
			const before = snapshotMesh(this.piece.mesh)
			const beforeFlat = cloneSnapshot(this.startingFlat)
			const after = snapshotMesh(this.ghost)
			const afterFlat = snapshotMesh(this.flatPreview)
			const id = this.piece.id
			const { controller, patchBaker } = this.editor
			const apply = (wrapped: MeshSnapshot, flat: MeshSnapshot) => {
				const piece = controller.project.placedMeshList.getById(id)
				if (!piece || piece.kind !== 'drapedPatch') return
				applyMeshSnapshot(piece.mesh, wrapped)
				piece.flatBackup?.geometry.dispose()
				piece.flatBackup = cloneSnapshot(flat)
				piece.bakeDirty = true
				patchBaker.invalidate(id)
				if (piece.visible) patchBaker.scheduleBake(id)
			}
			controller.historyController.execute({
				execute: () => apply(after, afterFlat),
				undo: () => apply(before, beforeFlat),
				isUndoable: () => true,
			})
		}
		this.clearPreview()
		this.startingFlat.geometry.dispose()
		return Boolean(changed)
	}

	public clearPreview(): void {
		if (!this.ghost) return
		this.ghost.removeFromParent()
		this.ghost.geometry.dispose()
		this.ghost = null
		this.flatPreview = null
	}
}
