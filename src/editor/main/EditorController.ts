import { VERTEX_SLIDE_CONSTANTS } from '@/editor/constants'
import { SurfaceTangentBasis } from '@/editor/lib/utils/SurfaceTangentBasis'
import { WrapPreviewGhost } from '@/editor/lib/widget/WrapPreviewGhost'
import { CIRCULAR_WRAP_COLUMNS, createCircularWrap } from '@/editor/main/CircularWrap'
import { Editor } from '@/editor/main/Editor'
import { poseArmGeometry, type ArmPose } from '@/editor/main/ArmPose'
import { ArmMeasurementProfile, sameArmMeasurements } from '@/editor/main/ArmMeasurements'
import type { ArmMeasurements } from '@/editor/main/ArmMeasurements'
import { HistoryController } from '@/editor/main/HistoryController'
import { SketchRegionStore } from '@/editor/main/SketchRegionStore'
import { Piece } from '@/editor/main/PlacedMeshList'
import { PlacedMeshRelaxer } from '@/editor/main/PlacedMeshRelaxer'
import { PlacedMeshWrapper } from '@/editor/main/PlacedMeshWrapper'
import { RegionMeshFactory } from '@/editor/main/RegionMeshFactory'
import { getCircularProjection } from '@/editor/services/CircularBake'
import { mirrorArmPlacement } from '@/editor/main/mirrorArmPlacement'
import { Project, type ArmSide } from '@/editor/main/Project'
import { PlacementTool } from '@/editor/main/tools/PlacementTool'
import { SelectTool } from '@/editor/main/tools/SelectTool'
import { TransformTool } from '@/editor/main/tools/TransformTool'
import { EditorToolId, IEditorTool } from '@/editor/main/tools/EditorTool'
import { RegionShape } from '@/editor/polygon/RegionShape'
import { Container } from '@/lib/di/container'
import { BufferGeometry, Float32BufferAttribute, Intersection, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, Texture, TextureLoader, Vector3 } from 'three'

export interface SketchEditorTarget {
	sketchId: string
	sketchUrl: string
}

export interface EditorState {
	activeToolId: EditorToolId
	selectedPlacedMeshId: string | null
	sketchEditorTarget: SketchEditorTarget | null
}

export class EditorController {
	private state: EditorState = {
		activeToolId: EditorToolId.Select,
		selectedPlacedMeshId: null,
		sketchEditorTarget: null,
	}

	private activeTool: IEditorTool | null = null

	private readonly selectTool: SelectTool
	private readonly transformTool: TransformTool
	private readonly placementTool: PlacementTool

	private pendingPlacement: { mesh: Mesh; sourceShape: RegionShape; texture: Texture; sketchAspect: number } | null = null

	private wrapPreviewFrames = new Map<string, number>()
	private wrapPreviewGhost: WrapPreviewGhost | null = null
	private wrapPreviewGhostMeshId: string | null = null
	private circularPreview: {
		id: string
		angle: number
		onValidity: (valid: boolean) => void
		mesh?: Mesh<BufferGeometry, MeshBasicMaterial>
		seam?: Line<BufferGeometry, LineBasicMaterial>
		frame?: number
	} | null = null
	private vertexPreviewId: string | null = null
	private measurementProfile: ArmMeasurementProfile | null = null
	private armSide: ArmSide = 'left'
	private armMeasurements: ArmMeasurements | null = null

	/** Live setting (not undo-tracked), read by SlideVertexInteractionHandler.computeFalloffWeights - see ReactBridge.setSlideVertexFalloffRadius. */
	private slideVertexFalloffRadius: number = VERTEX_SLIDE_CONSTANTS.FALLOFF_RADIUS

	public readonly historyController: HistoryController = new HistoryController(this)

	private subscriptions: Set<() => void> = new Set()

	public readonly project: Project

	public readonly sketchRegionStore: SketchRegionStore = new SketchRegionStore()

	public constructor(
		public readonly editor: Editor,
		private readonly container: Container
	) {
		this.project = new Project()

		this.selectTool = new SelectTool(this.editor)
		this.transformTool = new TransformTool(this.editor, this.container)
		this.placementTool = new PlacementTool(this.editor)
	}

	public getState(): EditorState {
		return this.state
	}

	private getMeasurementProfile(): ArmMeasurementProfile {
		return this.measurementProfile ??= new ArmMeasurementProfile(this.editor.previewMesh.mesh.geometry)
	}

	public setArmSide(side: ArmSide, mirrorPlacements = true): void {
		if (side === this.armSide) return
		this.armSide = side
		const arm = this.editor.previewMesh.mesh
		arm.scale.x = side === 'right' ? -1 : 1
		arm.updateMatrixWorld(true)
		this.editor.renderer.shadowMap.needsUpdate = true
		if (!mirrorPlacements) return

		const pieces = this.project.placedMeshList.getAll()
		for (const piece of pieces) {
			mirrorArmPlacement(piece.mesh)
			if (piece.flatBackup) mirrorArmPlacement(piece.flatBackup)
		}
		this.editor.reactBridge.setSelectedPlacedMeshId(null)
		this.historyController.clear()
	}

	public getSleeveLandmarkHeight(y: number): number {
		if (!this.armMeasurements) return y
		const profile = this.getMeasurementProfile()
		return profile.mapPoint(new Vector3(0, y, 0), profile.defaults, this.armMeasurements).y
	}

	public hasPendingPlacementPreview(): boolean {
		return this.getSelectedPlacedMesh()?.kind === 'regionMesh' || Boolean(this.circularPreview)
	}

	public getArmCentimetersPerUnit(): number {
		return this.getMeasurementProfile().cmPerUnit
	}

	public getDefaultArmMeasurements(): ArmMeasurements {
		return this.getMeasurementProfile().defaults
	}

	public migrateLegacyArmPieces(pieces: Piece[], measures: ArmMeasurements): void {
		const profile = this.getMeasurementProfile()
		for (const piece of pieces) profile.movePiece(piece.mesh, piece.flatBackup, measures, measures, true)
	}

	public getArmMeasurements(): ArmMeasurements | null {
		return this.armMeasurements
	}

	public makeArmGeometry(measures: ArmMeasurements | null): BufferGeometry {
		const profile = this.getMeasurementProfile()
		const geometry = this.editor.previewMesh.mesh.geometry.clone()
		profile.applyBody(measures ?? profile.defaults, geometry)
		return geometry
	}

	public previewArmMeasurements(measures: ArmMeasurements | null, pose?: ArmPose): void {
		if (!measures && !pose) {
			this.editor.setArmPreview(null)
			return
		}
		const geometry = this.makeArmGeometry(measures ?? this.armMeasurements)
		if (pose) {
			const profile = this.getMeasurementProfile()
			const { elbow, wrist } = profile.poseJoints(measures ?? this.armMeasurements ?? profile.defaults)
			poseArmGeometry(geometry, pose, elbow, wrist)
		}
		this.editor.setArmPreview(geometry)
	}

	public setArmMeasurements(measures: ArmMeasurements | null, movePieces: boolean): void {
		this.editor.setArmPreview(null)
		if (measures === this.armMeasurements) return
		const profile = this.getMeasurementProfile()
		const previous = this.armMeasurements ?? profile.defaults
		const next = measures ?? profile.defaults
		this.armMeasurements = measures
		if (sameArmMeasurements(previous, next)) return

		profile.applyBody(next)
		if (movePieces) {
			for (const piece of this.project.placedMeshList.getAll()) {
				profile.movePiece(piece.mesh, piece.flatBackup, previous, next, false, this.armSide === 'right')
				if (piece.kind === 'drapedPatch' && piece.bakeDirty) {
					this.editor.patchBaker.invalidate(piece.id)
					if (piece.visible) this.editor.patchBaker.scheduleBake(piece.id)
				}
			}
			const selected = this.getSelectedPlacedMesh()
			if (selected?.kind === 'regionMesh') {
				this.scheduleWrapPreview(selected.id)
			}
		}

	}

	public subscribe(callback: () => void): () => void {
		this.subscriptions.add(callback)
		return () => this.subscriptions.delete(callback)
	}

	private notifySubscribers(): void {
		for (const cb of this.subscriptions) {
			cb()
		}
	}

	public getActiveTool(): IEditorTool | null {
		return this.activeTool
	}

	public getSelectTool(): SelectTool {
		return this.selectTool
	}

	public getTransformTool(): TransformTool {
		return this.transformTool
	}

	public getPlacementTool(): PlacementTool {
		return this.placementTool
	}

	public setActiveTool(tool: IEditorTool): void {
		if (this.activeTool === tool) return
		if (this.activeTool) {
			this.activeTool.exitTool()
		}
		this.activeTool = tool
		this.state.activeToolId = tool.id
		tool.enterTool()
		this.notifySubscribers()
	}

	public setSelectedPlacedMeshId(id: string | null): void {
		const previousId = this.state.selectedPlacedMeshId
		if (previousId && previousId !== id) {
			this.clearWrapPreview(previousId)
			// Leaving a dirty drapedPatch's edit context - background-bake it now, in the
			// background, no explicit button/spinner. Ignored if it's not a dirty drapedPatch.
			this.editor.patchBaker.scheduleBake(previousId)
		}

		this.state.selectedPlacedMeshId = id
		this.notifySubscribers()

		if (id) {
			const entry = this.project.placedMeshList.getById(id)
			if (entry && entry.kind === 'regionMesh') {
				this.scheduleWrapPreview(id)
			}
		}

		this.syncActiveToolToTarget()
		this.refreshBakeAndVisibility()
	}

	/**
	 * The single boundary for widget lifetime: derives which tool *should* be
	 * active from current selection state and switches into it if it isn't
	 * already. A selected regionMesh always gets the combined TransformTool -
	 * its handles show immediately on selection, there's no separate mode
	 * button - anything else (nothing selected, or a wrapped drapedPatch,
	 * which has no transform handles) falls back to Select, tearing down any
	 * stale widget via that tool's own exitTool(). PlacementTool manages its
	 * own lifecycle explicitly (see beginMeshPlacement/placePendingMeshAt)
	 * and is left alone here. Called from setSelectedPlacedMeshId and from
	 * every HistoryController execute/undo/redo, since those are the only
	 * places domain state (selection, wrapped-ness, mesh existence) can change.
	 */
	public syncActiveToolToTarget(): void {
		if (this.activeTool === this.placementTool) {
			return
		}

		const selected = this.getSelectedPlacedMesh()
		const desiredTool: IEditorTool = selected && selected.kind === 'regionMesh' ? this.transformTool : this.selectTool

		if (this.activeTool !== desiredTool) {
			this.setActiveTool(desiredTool)
			return
		}
		if (this.activeTool === this.selectTool) {
			this.selectTool.reset()
		}
	}

	public getSelectedPlacedMeshId(): string | null {
		return this.state.selectedPlacedMeshId
	}

	public getSelectedPlacedMesh(): Piece | null {
		const selectedPlacedMeshId = this.state.selectedPlacedMeshId
		if (selectedPlacedMeshId === null) {
			return null
		}

		return this.project.placedMeshList.getById(selectedPlacedMeshId)
	}

	public getSlideVertexFalloffRadius(): number {
		return this.slideVertexFalloffRadius
	}

	public setSlideVertexFalloffRadius(radius: number): void {
		this.slideVertexFalloffRadius = radius
	}

	/** Live setting (not undo-tracked), immediately re-composited - see ReactBridge.setPlacedMeshContrast. */
	public setPlacedMeshContrast(id: string, contrast: number): void {
		const piece = this.project.placedMeshList.getById(id)
		if (!piece) return
		this.project.placedMeshList.setContrast(id, contrast)
		RegionMeshFactory.setContrast(piece.mesh, contrast)
		this.refreshBakeAndVisibility()
	}

	public setPlacedMeshOpacity(id: string, opacity: number): void {
		const piece = this.project.placedMeshList.getById(id)
		if (!piece) return
		piece.opacity = opacity
		RegionMeshFactory.setOpacity(piece.mesh, opacity)
		this.refreshBakeAndVisibility()
	}

	public openRegionEditor(target: SketchEditorTarget): void {
		this.state.sketchEditorTarget = target
		this.notifySubscribers()
	}

	public closeRegionEditor(): void {
		this.state.sketchEditorTarget = null
		this.notifySubscribers()
	}

	public getSketchEditorTarget(): SketchEditorTarget | null {
		return this.state.sketchEditorTarget
	}

	/**
	 * Loads the source image, crops it to the given region, and enters
	 * placement mode with the resulting mesh.
	 */
	public async beginPolygonMeshPlacement(imageUrl: string, shape: RegionShape): Promise<void> {
		const texture = await new TextureLoader().loadAsync(imageUrl)
		const image = texture.image as HTMLImageElement
		const aspect = image.width / image.height

		const regionMesh = RegionMeshFactory.createMesh(shape, texture, aspect)
		this.beginMeshPlacement(regionMesh, shape, texture, aspect)
	}

	/** Enters placement mode: the next click on the body mesh drops this mesh there. */
	public beginMeshPlacement(mesh: Mesh, sourceShape: RegionShape, texture: Texture, sketchAspect: number): void {
		this.pendingPlacement = { mesh, sourceShape, texture, sketchAspect }
		this.setActiveTool(this.placementTool)
	}

	public cancelMeshPlacement(): void {
		this.pendingPlacement = null
	}

	/**
	 * Places the pending mesh's center at the intersection point, oriented
	 * so its local +Z (the flat mesh's face normal) matches the
	 * surface normal. No lattice/curvature wrapping yet - rigid decal only.
	 */
	public placePendingMeshAt(intersection: Intersection): void {
		const pending = this.pendingPlacement
		if (!pending) {
			return
		}
		const { mesh, sourceShape, texture, sketchAspect } = pending

		const surfaceBasis = SurfaceTangentBasis.fromIntersection(intersection, this.editor.previewMesh.mesh)
		if (!surfaceBasis) {
			return
		}

		mesh.position.copy(intersection.point)
		mesh.quaternion.copy(SurfaceTangentBasis.quaternionFromBasis(surfaceBasis))

		this.pendingPlacement = null
		const command = this.editor.commandFactory.createAddPlacedMeshCommand(mesh, sourceShape, texture, sketchAspect)
		this.historyController.execute(command)
		this.setActiveTool(this.selectTool)

		// Select it immediately so its transform handles/context menu show up right away,
		// instead of leaving the user to hunt for the blue select dot after placing. Also force
		// widgets back on - the toggle only ever hides selection handles (it's disabled whenever
		// something is selected), so a prior toggle-off would otherwise leave the new piece's
		// transform handles invisible too. setSelectedPlacedMeshId positions/shows the context menu
		// itself - see ReactBridge.setSelectedPlacedMeshId.
		this.editor.reactBridge.setWidgetsVisible(true)
		const placedMeshId = command.getPlacedMeshId()
		this.editor.reactBridge.setSelectedPlacedMeshId(placedMeshId)
	}

	public deleteSelectedPlacedMesh(): void {
		const selectedPlacedMeshId = this.state.selectedPlacedMeshId
		if (!selectedPlacedMeshId) {
			return
		}
		this.historyController.execute(this.editor.commandFactory.createRemovePlacedMeshCommand(selectedPlacedMeshId))
		this.setSelectedPlacedMeshId(null)
	}

	/** Runs the wrap algorithm on the selected mesh. Returns whether it succeeded, so the UI can react to a failed wrap. */
	public wrapSelectedPlacedMesh(seamDegrees?: number): boolean {
		const selectedPlacedMeshId = this.state.selectedPlacedMeshId
		if (!selectedPlacedMeshId) {
			return false
		}
		const command = this.editor.commandFactory.createWrapPlacedMeshCommand(selectedPlacedMeshId, seamDegrees)
		this.historyController.execute(command)
		return command.didSucceed()
	}

	public setVertexPreview(id: string | null): void {
		if (this.vertexPreviewId === id) return
		this.vertexPreviewId = id
		this.refreshBakeAndVisibility()
	}

	/** Keep baked layers in stack order even when one of them is selected. */
	public refreshBakeAndVisibility(): void {
		const selected = this.getSelectedPlacedMesh()
		const previewId = this.circularPreview?.mesh ? this.circularPreview.id : null
		const liveId = selected?.kind === 'drapedPatch' &&
			(!selected.bakedTarget || selected.bakeDirty || selected.id === this.vertexPreviewId) ? selected.id : null
		for (const entry of this.project.placedMeshList.getAll()) {
			entry.mesh.visible = entry.visible && entry.id !== previewId &&
				(entry.kind === 'regionMesh' || !entry.bakedTarget || entry.id === liveId)
		}
		this.editor.bodyTextureComposer.compositeAll(previewId ?? liveId)
	}

	/** Runs the relax pass on the selected drapedPatch and pushes the result as one undoable step - see PlacedMeshRelaxer. */
	public relaxSelectedPlacedMesh(strength: number, iterations: number, boundaryWeight: number): void {
		const selectedPlacedMeshId = this.state.selectedPlacedMeshId
		if (!selectedPlacedMeshId) {
			return
		}
		const entry = this.project.placedMeshList.getById(selectedPlacedMeshId)
		if (!entry || entry.kind !== 'drapedPatch' || entry.circular) {
			return
		}

		const beforePositions = Float32Array.from(entry.mesh.geometry.attributes.position.array)
		PlacedMeshRelaxer.relax(entry.mesh, entry.flatBackup!, this.editor.previewMesh.mesh, strength, iterations, boundaryWeight)
		const afterPositions = Float32Array.from(entry.mesh.geometry.attributes.position.array)

		this.historyController.execute(
			this.editor.commandFactory.createUpdateWrappedMeshVerticesCommand(selectedPlacedMeshId, beforePositions, afterPositions)
		)
	}

	public unwrapSelectedPlacedMesh(): void {
		const selectedPlacedMeshId = this.state.selectedPlacedMeshId
		if (!selectedPlacedMeshId) {
			return
		}
		this.historyController.execute(this.editor.commandFactory.createUnwrapPlacedMeshCommand(selectedPlacedMeshId))
	}

	public getCircularSeamAngle(piece: Piece): number {
		const positions = piece.mesh.geometry.getAttribute('position')
		const opposite = CIRCULAR_WRAP_COLUMNS / 2
		if (positions.count <= opposite) return 0
		piece.mesh.updateMatrixWorld(true)
		const start = new Vector3().fromBufferAttribute(positions, 0).applyMatrix4(piece.mesh.matrixWorld)
		const end = new Vector3().fromBufferAttribute(positions, opposite).applyMatrix4(piece.mesh.matrixWorld)
		return (Math.round(Math.atan2(start.z - end.z, start.x - end.x) * 180 / Math.PI) + 360) % 360
	}

	private createCircularGeometry(piece: Piece, angle: number, offset = 0): BufferGeometry | null {
		const flat = piece.flatBackup
		if (piece.kind === 'drapedPatch' && (!piece.circular || !flat)) return null
		const source = flat ? new Mesh(flat.geometry, piece.mesh.material) : piece.mesh
		if (flat) {
			source.position.copy(piece.mesh.position)
			source.quaternion.copy(piece.mesh.quaternion)
			source.scale.copy(piece.mesh.scale)
		}
		return createCircularWrap(source, this.editor.previewMesh.mesh, piece.sourceShape, angle, offset, piece.circular ? getCircularProjection(piece.mesh)?.direction : undefined)
	}

	public changeCircularSeam(angle: number): boolean {
		const piece = this.getSelectedPlacedMesh()
		if (piece?.kind !== 'drapedPatch' || !piece.circular) return false
		if (angle === this.getCircularSeamAngle(piece)) return true
		const next = this.createCircularGeometry(piece, angle)
		if (!next) return false
		const previous = piece.mesh.geometry.clone()
		const apply = (geometry: BufferGeometry) => {
			const entry = this.project.placedMeshList.getById(piece.id)
			if (entry?.kind !== 'drapedPatch' || !entry.circular) return
			this.clearWrapPreview(entry.id)
			entry.mesh.geometry.dispose()
			entry.mesh.geometry = geometry.clone()
			entry.bakeDirty = true
			this.editor.patchBaker.invalidate(entry.id)
			if (entry.visible) this.editor.patchBaker.scheduleBake(entry.id)
		}
		this.historyController.execute({
			execute: () => apply(next),
			undo: () => apply(previous),
			isUndoable: () => true,
		})
		return true
	}

	public setCircularWrapPreview(id: string, angle: number, onValidity: (valid: boolean) => void): void {
		if (this.state.selectedPlacedMeshId !== id) return
		if (this.circularPreview?.id !== id) {
			this.clearWrapPreview(id)
			this.circularPreview = { id, angle, onValidity }
		} else {
			this.circularPreview.angle = angle
			this.circularPreview.onValidity = onValidity
		}
		this.scheduleWrapPreview(id)
	}

	public disposeWrapPreviews(): void {
		if (this.circularPreview) this.clearWrapPreview(this.circularPreview.id)
		this.wrapPreviewFrames.forEach((frame) => cancelAnimationFrame(frame))
		this.wrapPreviewFrames.clear()
	}

	public closeCircularWrapPreview(id: string): void {
		if (this.circularPreview?.id !== id) return
		this.clearWrapPreview(id)
		this.refreshBakeAndVisibility()
		if (this.state.selectedPlacedMeshId === id && this.getSelectedPlacedMesh()?.kind === 'regionMesh') {
			this.scheduleWrapPreview(id)
		}
	}

	private updateCircularWrapPreview(): void {
		const preview = this.circularPreview
		if (!preview) return
		preview.frame = undefined
		const entry = this.getSelectedPlacedMesh()
		if (entry?.id !== preview.id) return
		const hadPreview = Boolean(preview.mesh)
		// Lift the preview slightly so polygon chords do not intersect the arm at the silhouette.
		const geometry = this.createCircularGeometry(entry, preview.angle, 0.002)
		if (geometry) {
			if (preview.mesh) {
				preview.mesh.geometry.dispose()
				preview.mesh.geometry = geometry
			} else {
				const mesh = RegionMeshFactory.createMeshFromGeometry(geometry, entry.texture) as Mesh<BufferGeometry, MeshBasicMaterial>
				mesh.name = 'CircularWrapPreview'
				mesh.material.depthTest = true
				mesh.material.depthWrite = false
				preview.mesh = mesh
				preview.seam = new Line(new BufferGeometry(), new LineBasicMaterial({
					color: 0xffc37a,
					transparent: true,
					depthWrite: false,
				}))
				preview.seam.name = 'CircularWrapSeam'
				preview.seam.renderOrder = mesh.renderOrder + 1
				mesh.add(preview.seam)
				this.editor.previewScene.add(mesh)
			}
			const seam = preview.seam!
			const positions = geometry.getAttribute('position')
			const points: number[] = []
			for (let i = 0; i < positions.count; i += CIRCULAR_WRAP_COLUMNS + 1) {
				points.push(positions.getX(i), positions.getY(i), positions.getZ(i))
			}
			seam.geometry.dispose()
			seam.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3))
			preview.mesh.position.copy(entry.mesh.position)
			preview.mesh.quaternion.copy(entry.mesh.quaternion)
			preview.mesh.scale.copy(entry.mesh.scale)
			preview.mesh.visible = entry.visible
			RegionMeshFactory.setContrast(preview.mesh, entry.contrast)
			RegionMeshFactory.setOpacity(preview.mesh, entry.opacity)
		} else {
			this.removeCircularPreviewMesh()
		}
		if (hadPreview !== Boolean(preview.mesh)) this.refreshBakeAndVisibility()
		preview.onValidity(geometry !== null)
	}

	private removeCircularPreviewMesh(): void {
		const preview = this.circularPreview
		if (!preview?.mesh) return
		this.editor.previewScene.remove(preview.mesh)
		preview.mesh.geometry.dispose()
		preview.mesh.material.dispose()
		preview.seam?.geometry.dispose()
		preview.seam?.material.dispose()
		preview.seam = undefined
		preview.mesh = undefined
	}

	/** Coalesce transform events into one preview of the latest pose per frame. */
	public scheduleWrapPreview(placedMeshId: string): void {
		const circular = this.circularPreview
		if (circular?.id === placedMeshId) {
			if (circular.frame === undefined) {
				circular.frame = requestAnimationFrame(() => this.updateCircularWrapPreview())
			}
			return
		}
		if (this.wrapPreviewFrames.has(placedMeshId)) return
		const frame = requestAnimationFrame(() => {
			this.wrapPreviewFrames.delete(placedMeshId)
			this.runWrapPreview(placedMeshId)
		})
		this.wrapPreviewFrames.set(placedMeshId, frame)
	}

	/** Cancels any pending/shown preview for this mesh - call when it's deselected, deleted, or wrapped. */
	public clearWrapPreview(placedMeshId: string): void {
		if (this.circularPreview?.id === placedMeshId) {
			if (this.circularPreview.frame !== undefined) cancelAnimationFrame(this.circularPreview.frame)
			this.removeCircularPreviewMesh()
			this.circularPreview = null
		}
		const frame = this.wrapPreviewFrames.get(placedMeshId)
		if (frame !== undefined) {
			cancelAnimationFrame(frame)
			this.wrapPreviewFrames.delete(placedMeshId)
		}

		this.project.placedMeshList.setWrapPreviewValid(placedMeshId, null)

		if (this.wrapPreviewGhostMeshId === placedMeshId) {
			this.wrapPreviewGhost?.hide()
			this.wrapPreviewGhostMeshId = null
		}
	}

	/**
	 * Shows a computed wrap attempt (success or failure) on the ghost - never
	 * on the real mesh, which stays flat and untouched until a wrap actually
	 * commits. Used by both the debounced preview and a failed Wrap click, so
	 * a failure never needs its own separate flash-then-revert on the real mesh.
	 */
	public showWrapAttemptResult(placedMeshId: string, geometry: BufferGeometry, success: boolean): void {
		const entry = this.project.placedMeshList.getById(placedMeshId)
		if (!entry) {
			geometry.dispose()
			return
		}

		const validityChanged = entry.wrapPreviewValid !== success
		this.project.placedMeshList.setWrapPreviewValid(placedMeshId, success)
		if (!this.wrapPreviewGhost) {
			this.wrapPreviewGhost = new WrapPreviewGhost(this.editor.previewScene)
		}
		this.wrapPreviewGhost.update(entry.mesh, geometry, success)
		this.wrapPreviewGhostMeshId = placedMeshId

		if (validityChanged) this.notifySubscribers()
	}

	private runWrapPreview(placedMeshId: string): void {
		// Selection may have moved on by the time the debounce fires.
		if (this.state.selectedPlacedMeshId !== placedMeshId) {
			return
		}

		const entry = this.project.placedMeshList.getById(placedMeshId)
		if (!entry || entry.kind === 'drapedPatch') {
			this.clearWrapPreview(placedMeshId)
			return
		}

		const preview = PlacedMeshWrapper.preview(entry.mesh, this.editor.previewMesh.mesh)
		if (!preview) {
			const validityChanged = entry.wrapPreviewValid !== null
			this.clearWrapPreview(placedMeshId)
			if (validityChanged) this.notifySubscribers()
			return
		}

		this.showWrapAttemptResult(placedMeshId, preview.geometry, preview.success)
	}
}
