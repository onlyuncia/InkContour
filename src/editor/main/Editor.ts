import { EditorToolId } from '@/editor/main/tools/EditorTool'
import { applySceneFrame, type SceneFrame } from '@/editor/main/SceneFrame'
import type { RegionShape } from '@/editor/polygon/RegionShape'
import type { CameraView } from '@/editor/main/Project'
import { WRIST_Y } from '@/editor/main/ArmMeasurements'
import { EDITOR_CONSTANTS } from '@/editor/constants'
import { CanvasEventHandler } from '@/editor/interaction/CanvasEventHandler'
import { Visual3dDebugger } from '@/editor/lib/utils/Visual3dDebugger'
import { CameraUpdateController } from '@/editor/main/CameraUpdateController'
import { CommandFactory } from '@/editor/main/commands/CommandFactory'
import { EditorController } from '@/editor/main/EditorController'
import { EditorKeyboardHandler } from '@/editor/main/EditorKeyboardHandler'
import { ILightingSetup } from '@/editor/main/environment/ILightingSetup'
import { HitTester } from '@/editor/main/HitTester'
import { PreviewMesh } from '@/editor/main/PreviewMesh'
import { ReactBridge } from '@/editor/main/ReactBridge'
import { BodyTextureComposer } from '@/editor/services/BodyTextureComposer'
import type { BodyLayerActions } from '@/editor/services/BodyStudy'
import { PatchBaker } from '@/editor/services/PatchBaker'
import { ProjectRecord } from '@/editor/types/projectTypes'
import { Container } from '@/lib/di/container'
import { Box3, BufferGeometry, Euler, Group, MathUtils, Mesh, PerspectiveCamera, Scene, Texture, Vector3, WebGLRenderer } from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { GammaCorrectionShader } from 'three/examples/jsm/shaders/GammaCorrectionShader.js'
import { VignetteShader } from 'three/examples/jsm/shaders/VignetteShader.js'

const SLEEVE_VIEWS = [
	{ label: 'Front view', filename: '01-front.png', angle: 0 },
	{ label: 'Right view', filename: '02-right.png', angle: Math.PI / 2 },
	{ label: 'Back view', filename: '03-back.png', angle: Math.PI },
	{ label: 'Left view', filename: '04-left.png', angle: -Math.PI / 2 },
] as const

export class Editor {
	public previewScene: Scene
	public overlayScene: Scene
	public lightsGroup!: Group

	public camera: PerspectiveCamera
	public renderer: WebGLRenderer
	public composer: EffectComposer
	private readonly renderPass: RenderPass
	public controls: OrbitControls
	public resizeObserver: ResizeObserver
	public handleResize = () => {
		window.clearTimeout(this.resizeTimer)
		this.resizeTimer = window.setTimeout(() => {
			this.resizePending = true
		}, 70)
	}

	public readonly controller: EditorController = new EditorController(this, this.container)

	public readonly commandFactory: CommandFactory = new CommandFactory(this.controller)

	public readonly hitTester: HitTester

	public readonly canvasEventHandler: CanvasEventHandler

	// Declared before patchBaker - PatchBaker's constructor wires it into its UVSearchAlgorithm
	// (see PatchBaker constructor), and class field initializers run in declaration order, so it
	// must exist first or that wiring silently receives undefined.
	public readonly visual3dDebugger: Visual3dDebugger = new Visual3dDebugger()

	public readonly patchBaker: PatchBaker = new PatchBaker(this)

	public readonly bodyTextureComposer: BodyTextureComposer = new BodyTextureComposer(this)

	public readonly reactBridge: ReactBridge = new ReactBridge(this)

	public readonly keyboardHandler: EditorKeyboardHandler = new EditorKeyboardHandler(this.controller)

	public readonly cameraUpdateController: CameraUpdateController = new CameraUpdateController()

	public projectId: string | null = null

	public bodyStudyOpen = false
	public armSurfaceMeasurementActive = false
	public bodyStudyControls?: OrbitControls
	public bodyCurrentMeasurements?: () => import('@/editor/services/BodyMeasurements').BodyMeasurements | undefined
	public bodyVariant?: () => import('@/editor/services/BodyMeasurements').BodyVariant | undefined
	public makeBodyComparison?: (file: import('./ProjectFile').ProjectFile, variant: import('@/editor/services/BodyMeasurements').BodyVariant) => Promise<import('@/editor/services/VariantScene').VariantScene>
	public clearBodyTattoos?: () => void
	public restoreBodyTattoos?: () => Promise<void>
	public confirmBodyTattoo?: () => void
	public cancelBodyTattoo?: () => void
	public deleteBodyTattoo?: () => void
	public toggleBodyTattooFitting?: () => void
	public pickUpBodyTattoo?: () => void
	public bodyLayers?: BodyLayerActions
	public sceneFrame?: SceneFrame
	public beforeSceneRender?: () => void
	public bodyStudyFrame?: (seconds: number) => void
	public automaticRotation = true
	public automaticRotationSpeed = 4
	private lastFrameTime?: number
	private orbitPausedUntil = 0
	public invalidateBodyStudy?: () => void
	public bodyStudyCapture?: {
		current: () => Promise<Blob>
		views: (labels?: readonly string[]) => Promise<{ label: string; filename: string; blob: Blob }[]>
	}
	public bodyStudyPlacement?: (imageUrl: string, shape: RegionShape, cutout: boolean) => Promise<void>
	private animateId: number | null = null
	private resizeTimer: number | undefined
	private resizePending = true
	private viewportWidth = 0
	private viewportHeight = 0
	private armPreview: BufferGeometry | null = null

	public constructor(
		public readonly previewMesh: PreviewMesh,
		public readonly containerElement: HTMLElement,
		private readonly width: number,
		private readonly height: number,
		private readonly lightingSetup: ILightingSetup,
		private readonly environmentMap: Texture,
		renderer: WebGLRenderer,
		private readonly container: Container
	) {
		this.previewScene = new Scene()

		this.overlayScene = new Scene()

		// Wired to PatchBaker's active UVSearchAlgorithm (see PatchBaker constructor) to
		// visualize the expanded patch geometry and hit rays during UV search - also
		// available for ad-hoc debug use elsewhere.
		this.visual3dDebugger.setScene(this.overlayScene)

		this.camera = new PerspectiveCamera(
			EDITOR_CONSTANTS.CAMERA_FOV,
			this.width / this.height,
			EDITOR_CONSTANTS.CAMERA_NEAR,
			EDITOR_CONSTANTS.CAMERA_FAR
		)
		this.camera.name = 'EditorCamera'
		this.camera.position.set(2.0, 2.0, 2.0)
		this.camera.lookAt(0, 0, 0)

		this.renderer = renderer
		this.renderer.domElement.tabIndex = -1
		this.renderer.domElement.classList.add('editor-webgl-canvas')
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
		this.containerElement.appendChild(this.renderer.domElement)

		this.controls = new OrbitControls(this.camera, this.renderer.domElement)
		this.controls.enableDamping = true
		this.controls.dampingFactor = 0.05
		this.controls.minDistance = 1
		this.controls.maxDistance = 20
		this.controls.enablePan = true
		this.controls.enableZoom = true
		this.controls.addEventListener('start', this.pauseAutomaticOrbit)
		this.controls.addEventListener('end', this.pauseAutomaticOrbit)
		this.controls.saveState()
		this.reactBridge.bindControlsListeners()

		this.lightsGroup = this.lightingSetup.setup()
		this.previewScene.add(this.lightsGroup)

		this.previewScene.environment = this.environmentMap
		this.previewScene.environmentIntensity = 0.15
		this.previewScene.background = this.environmentMap
		this.previewScene.backgroundIntensity = 0.025
		this.previewScene.backgroundBlurriness = 0.25
		this.previewScene.backgroundRotation = new Euler(0, 0, 0)
		this.reactBridge.applyInitialViewSettings()

		this.previewScene.add(this.previewMesh.mesh)

		// this.controller.setRuntimeContext(this.overlayScene, this.previewMesh.mesh)

		this.composer = new EffectComposer(renderer)
		this.composer.setSize(this.width, this.height)

		this.renderPass = new RenderPass(this.previewScene, this.camera)
		this.composer.addPass(this.renderPass)

		const gammaPass = new ShaderPass(GammaCorrectionShader)
		this.composer.addPass(gammaPass)

		const vignettePass = new ShaderPass(VignetteShader)
		vignettePass.uniforms['offset'].value = 0.2
		vignettePass.uniforms['darkness'].value = 2

		this.composer.addPass(vignettePass)

		this.resizeObserver = new ResizeObserver(this.handleResize)
		this.resizeObserver.observe(this.containerElement)

		window.addEventListener('resize', this.handleResize)

		this.hitTester = new HitTester(this)
		this.canvasEventHandler = new CanvasEventHandler(this, this.container)
		this.controller.setActiveTool(this.controller.getSelectTool())
	}

	public async setProjectData(projectData: ProjectRecord): Promise<void> {
		this.projectId = projectData.id
	}

	public destroy(): void {
		window.clearTimeout(this.resizeTimer)
		this.controller.disposeWrapPreviews()
		this.setArmPreview(null)
		this.keyboardHandler.destroy()
		this.patchBaker.destroy()
		this.bodyTextureComposer.destroy()

		if (this.animateId) {
			cancelAnimationFrame(this.animateId)
		}

		if (this.renderer.domElement.parentNode === this.containerElement) {
			this.containerElement.removeChild(this.renderer.domElement)
		}

		if (this.previewScene.environment) {
			this.previewScene.environment.dispose()
			this.previewScene.environment = null
		}

		this.previewScene.background = null

		// TODO recheck cleanup
		this.previewScene.traverse((child) => {
			if (child instanceof Mesh) {
				if (child.geometry) {
					child.geometry.dispose()
				}
				if (child.material) {
					if (Array.isArray(child.material)) {
						child.material.forEach((mat) => mat.dispose())
					} else {
						child.material.dispose()
					}
				}
			}
		})

		this.composer.dispose()
		this.renderer.dispose()
		this.reactBridge.unbindControlsListeners()
		this.controls.removeEventListener('start', this.pauseAutomaticOrbit)
		this.controls.removeEventListener('end', this.pauseAutomaticOrbit)
		this.controls.dispose()

		this.resizeObserver.disconnect()
		window.removeEventListener('resize', this.handleResize)
	}

	public pauseAutomaticOrbit = () => { this.orbitPausedUntil = performance.now() + 1400 }

	public updateAutomaticOrbit(orbit: OrbitControls, seconds: number, allowed = true) {
		const state = this.reactBridge.state
		orbit.autoRotate = allowed && this.automaticRotation && this.orbitPausedUntil <= performance.now() &&
			!state.blocking && !state.sketchEditorTarget && !this.containerElement.closest('main')?.querySelector('[data-model-picking="true"]')
		orbit.autoRotateSpeed = this.automaticRotationSpeed / 6
		orbit.update(seconds)
		orbit.autoRotate = false
	}

	public update(seconds = 0) {
		const { tool, selectedPlacedMeshId } = this.reactBridge.state
		this.updateAutomaticOrbit(this.controls, seconds, tool === EditorToolId.Select && !selectedPlacedMeshId && !this.armPreview && !this.armSurfaceMeasurementActive)
		this.cameraUpdateController.notify()
	}

	public renderBody(group: Group, camera: PerspectiveCamera): void {
		const hidden = this.previewScene.children.filter(child =>
			child !== group && child.visible)
		try {
			for (const child of hidden) child.visible = false
			group.visible = true
			this.renderPass.camera = camera
			this.composer.render()
		} finally {
			this.renderPass.camera = this.camera
			group.visible = false
			for (const child of hidden) child.visible = true
		}
	}

	public render(): void {
		if (this.armPreview) {
			this.renderArmPreview(this.armPreview)
			return
		}
		this.composer.render()
		const autoClear = this.renderer.autoClear
		this.renderer.autoClear = false
		this.renderer.render(this.overlayScene, this.camera)
		this.renderer.autoClear = autoClear
	}

	public get isArmPreviewActive(): boolean {
		return this.armPreview !== null
	}

	public setArmPreview(geometry: BufferGeometry | null): void {
		this.armPreview?.dispose()
		this.armPreview = geometry
	}

	private renderArmPreview(geometry: BufferGeometry): void {
		const body = this.previewMesh.mesh
		const originalGeometry = body.geometry
		const hidden = this.previewScene.children.filter((object) => object instanceof Mesh && object !== body && object.visible)

		// Draw the tentative body with the existing UV layers, then restore the live scene.
		body.geometry = geometry
		for (const object of hidden) object.visible = false
		try {
			this.composer.render()
		} finally {
			body.geometry = originalGeometry
			for (const object of hidden) object.visible = true
		}
	}

	public captureRender(camera = this.camera, group?: Group): Promise<Blob> {
		return new Promise((resolve, reject) => {
			const canvas = this.renderer.domElement
			if (!canvas.width || !canvas.height || this.renderer.getContext().isContextLost()) {
				reject(new Error('The 3D viewport is unavailable.'))
				return
			}
			// Captures use the entire output frame, without viewport UI insets.
			const outputCamera = camera.clone()
			outputCamera.aspect = canvas.width / canvas.height
			outputCamera.clearViewOffset()
			this.renderPass.camera = outputCamera
			try {
				if (group) this.renderBody(group, outputCamera)
				else this.composer.render()
				canvas.toBlob((blob) => {
					if (blob) resolve(blob)
					else reject(new Error('The viewport could not be captured.'))
				}, 'image/png')
			} finally {
				this.renderPass.camera = this.camera
				if (group) this.invalidateBodyStudy?.()
			}
		})
	}

	public captureSleeveViews(labels?: readonly string[]): Promise<{ label: string; filename: string; blob: Blob }[]> {
		const bounds = new Box3().setFromObject(this.previewMesh.mesh)
		const target = bounds.getCenter(new Vector3())
		const start = this.controls.position0.clone().sub(this.controls.target0)
		const axis = new Vector3(0, 1, 0)
		const directions = SLEEVE_VIEWS.map(({ angle }) => start.clone().normalize().applyAxisAngle(axis, angle))
		const halfHeight = Math.tan(MathUtils.degToRad(this.camera.fov / 2)) / this.controls.zoom0
		const halfWidth = halfHeight * (this.viewportWidth / this.viewportHeight || 1)
		let distance = start.length()
		// Fit all four views with one distance, leaving a margin around the arm.
		for (const direction of directions) {
			const right = new Vector3().crossVectors(axis, direction).normalize()
			const up = new Vector3().crossVectors(direction, right)
			for (const x of [bounds.min.x, bounds.max.x]) {
				for (const y of [bounds.min.y, bounds.max.y]) {
					for (const z of [bounds.min.z, bounds.max.z]) {
						const point = new Vector3(x, y, z).sub(target)
						const fit = Math.max(Math.abs(point.dot(right)) / halfWidth, Math.abs(point.dot(up)) / halfHeight)
						distance = Math.max(distance, point.dot(direction) + fit / 0.9)
					}
				}
			}
		}
		return Promise.all(SLEEVE_VIEWS.map(async ({ label, filename }, index) => {
			if (labels && !labels.includes(label)) return null
			const camera = this.camera.clone()
			camera.position.copy(directions[index]).multiplyScalar(distance).add(target)
			camera.zoom = this.controls.zoom0
			camera.lookAt(target)
			camera.updateProjectionMatrix()
			return { label, filename, blob: await this.captureRender(camera) }
		})).then((views) => views.filter((view) => view !== null))
	}

	public captureHandViews(labels?: readonly string[]): Promise<{ label: string; filename: string; blob: Blob }[]> {
		const body = this.previewMesh.mesh
		body.updateWorldMatrix(true, false)
		const wrist = this.controller.getSleeveLandmarkHeight(WRIST_Y)
		const sample = new Vector3()
		const hasHandPiece = this.controller.project.placedMeshList.getAll().some((piece) => {
			if (!piece.visible || piece.kind !== 'drapedPatch' || !piece.opacity) return false
			piece.mesh.updateWorldMatrix(true, false)
			const positions = piece.mesh.geometry.getAttribute('position')
			for (let i = 0; i < positions.count; i++) {
				sample.fromBufferAttribute(positions, i)
				piece.mesh.localToWorld(sample)
				if (body.worldToLocal(sample).y < wrist) return true
			}
			return false
		})
		if (!hasHandPiece) return Promise.resolve([])

		const bounds = new Box3()
		const positions = body.geometry.getAttribute('position')
		for (let i = 0; i < positions.count; i++) {
			sample.fromBufferAttribute(positions, i)
			if (sample.y <= wrist + 0.12) bounds.expandByPoint(body.localToWorld(sample))
		}
		if (bounds.isEmpty()) return Promise.resolve([])
		const center = bounds.getCenter(new Vector3())
		const size = bounds.getSize(new Vector3())
		const camera = this.camera.clone()
		camera.zoom = 1
		const halfFov = Math.tan(MathUtils.degToRad(camera.fov / 2))
		const distance = size.x / 2 + Math.max(size.y, size.z / (this.viewportWidth / this.viewportHeight || 1)) / (1.65 * halfFov)
		return Promise.all([
			{ direction: -1, label: 'Palm close-up', filename: '05-hand-palm.png' },
			{ direction: 1, label: 'Hand back close-up', filename: '06-hand-back.png' },
		].filter(({ label }) => !labels || labels.includes(label)).map(async ({ direction, label, filename }) => {
			const view = camera.clone()
			view.position.copy(center).add(new Vector3(direction * distance, 0, 0))
			view.lookAt(center)
			view.updateProjectionMatrix()
			return { label, filename, blob: await this.captureRender(view) }
		}))
	}

	public getCameraView(): CameraView {
		return { position: this.camera.position.toArray(), target: this.controls.target.toArray(), zoom: this.camera.zoom }
	}

	public setCameraView(view: CameraView): void {
		const { enableDamping } = this.controls
		this.controls.enableDamping = false
		this.controls.update()
		this.controls.target.fromArray(view.target)
		this.camera.position.fromArray(view.position)
		this.camera.zoom = view.zoom
		this.controls.update()
		this.updateCameraMatrix()
		this.controls.enableDamping = enableDamping
	}

	public resetView(): void {
		const { enableDamping } = this.controls
		this.controls.enableDamping = false
		this.controls.update()
		this.controls.reset()
		this.controls.enableDamping = enableDamping
	}

	private resize(): void {
		this.resizePending = false

		const width = this.containerElement.clientWidth
		const height = this.containerElement.clientHeight
		if (!width || !height) return
		const pixelRatio = Math.min(window.devicePixelRatio, 2)
		const ratioChanged = this.renderer.getPixelRatio() !== pixelRatio
		if (width === this.viewportWidth && height === this.viewportHeight && !ratioChanged) return
		this.viewportWidth = width
		this.viewportHeight = height
		if (!this.sceneFrame) {
			this.camera.aspect = width / height
			this.camera.updateProjectionMatrix()
		}
		this.renderer.setDrawingBufferSize(width, height, pixelRatio)
		if (ratioChanged) this.composer.setPixelRatio(pixelRatio)
		this.composer.setSize(width, height)
	}

	public setSceneFrame(frame: SceneFrame) {
		this.sceneFrame = frame
		// The reference arm's saved default targets the forearm below its silhouette center.
		applySceneFrame(this.camera, { ...frame, top: frame.top + frame.height * .09 })
		this.invalidateBodyStudy?.()
	}

	public getDomElement(): HTMLElement {
		return this.renderer.domElement
	}

	public updateCameraMatrix(): void {
		this.camera.updateProjectionMatrix()
		this.camera.updateMatrixWorld(true)
	}

	public setLightRotation(angle: number): void {
		this.lightsGroup.rotation.y = angle
		this.invalidateBodyStudy?.()
	}

	public setBackgroundRotation(angle: number): void {
		this.previewScene.backgroundRotation.z = angle
		this.invalidateBodyStudy?.()
	}

	public getOverlayScene(): Scene {
		return this.overlayScene
	}

	public animate(now = performance.now()): void {
		const seconds = Math.max(0, Math.min(40, now - (this.lastFrameTime ?? now))) / 1000
		this.lastFrameTime = now
		this.beforeSceneRender?.()
		// Resize only after the viewport settles. Projection can follow panels every frame.
		if (this.resizePending) this.resize()
		if (this.bodyStudyOpen) {
			this.bodyStudyFrame?.(seconds)
		} else {
			this.update(seconds)
			this.render()
		}
		this.animateId = requestAnimationFrame(time => this.animate(time))
	}
}
