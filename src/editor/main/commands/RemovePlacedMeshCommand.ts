import { EditorCommand } from '@/editor/main/EditorCommand'
import { EditorController } from '@/editor/main/EditorController'
import { Piece } from '@/editor/main/PlacedMeshList'

export class RemovePlacedMeshCommand implements EditorCommand {
	private removedEntry: Piece | null = null

	public constructor(
		private readonly placedMeshId: string,
		private readonly controller: EditorController
	) {}

	public execute(): void {
		const entry = this.controller.project.placedMeshList.getById(this.placedMeshId)
		if (!entry) {
			return
		}
		this.removedEntry = entry
		this.controller.editor.previewScene.remove(entry.mesh)
		this.controller.project.placedMeshList.removeById(this.placedMeshId)
		if (this.controller.getSelectedPlacedMeshId() === entry.id) {
			this.controller.editor.reactBridge.setSelectedPlacedMeshId(null)
		}
	}

	public undo(): void {
		const entry = this.removedEntry
		if (!entry) {
			return
		}
		this.controller.editor.previewScene.add(entry.mesh)
		entry.bakedTarget = null
		entry.bakeCoverage = null
		entry.bakeDirty = entry.kind === 'drapedPatch'
		this.controller.project.placedMeshList.restoreRemoved(entry)
		if (entry.kind === 'regionMesh') {
			this.controller.editor.reactBridge.setSelectedPlacedMeshId(entry.id)
		} else if (entry.visible) {
			this.controller.editor.patchBaker.scheduleBake(entry.id)
		}
	}

	public redo(): void {
		this.execute()
	}

	public isUndoable(): boolean {
		return this.removedEntry !== null
	}
}
