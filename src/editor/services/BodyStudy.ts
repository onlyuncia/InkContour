import { applySceneFrame } from '@/editor/main/SceneFrame'
import { Box3, BufferGeometry, CanvasTexture, DirectionalLight, Group, HemisphereLight, Line, LineBasicMaterial, Points, PointsMaterial, type Intersection, Matrix3, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NoBlending, Object3D, PerspectiveCamera, Plane, PlaneGeometry, Quaternion, Raycaster, RectAreaLight, SRGBColorSpace, Texture, Triangle, Vector2, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh'
import { invalidateBodyTattooChart, projectBodyTattoo, type BodyTattooPose } from './BodyTattooProjection'
import { SurfaceDistance } from './SurfaceDistance'
import type { SavedBodyTattoo } from './BodyTattooSnapshot'
import { emptyBodyUvLayers, setBodyUvReferencePositions, type BodyUvLayer } from './BodyUvMaps'
import { BodyMeasurementProfile, sameBodyMeasurements, type BodyMeasurements, type BodyVariant } from './BodyMeasurements'
import { computeProjectedWidgetScale, SELECT_MARKER_DIAMETER } from '@/editor/lib/widget/screenSpaceScale'
import { TransformWidget } from '@/editor/lib/widget/TransformWidget'
import { CORNER_HANDLE_SIGNS, EDGE_HANDLE_SIGNS, type TransformHandleId } from '@/editor/lib/widget/TransformHandleLayout'
import { HitResultType } from '@/editor/main/HitTester'
import { glassMarkerMaterial } from '@/editor/lib/widget/glassMarkerMaterial'
import { WrappedMeshWireframeOverlay } from '@/editor/lib/widget/WrappedMeshWireframeOverlay'
import { PlacementCursorArrow } from '@/editor/lib/widget/PlacementCursorArrow'
import { BASE_URL } from '@/editor/constants'
import type { Editor } from '@/editor/main/Editor'
import type { VariantScene } from './VariantScene'
import type { ProjectFile, ProjectImage } from '@/editor/main/ProjectFile'
import type { RegionShape } from '@/editor/polygon/RegionShape'
import { getRegionOutlinePoints } from '@/editor/lib/utils/RegionOutline'
import { RegionMeshFactory } from '@/editor/main/RegionMeshFactory'
import { v4 as uuid } from 'uuid'

export const bodyViews = ['Overview', 'Face detail', 'Hand detail', 'Right hand detail', 'Forearm zone', 'Shoulder detail', 'Back detail', 'Shin detail'] as const
export type BodyView = typeof bodyViews[number]
export type { BodyVariant } from './BodyMeasurements'
export type BodyLayer = {
	kind: 'body'
	id: string
	name: string
	visible: boolean
	thumbnail?: string
	widthCm?: number
	heightCm?: number
	stackIndex: number
	contrast: number
	opacity: number
}
export type BodyLayerActions = {
	select: (id: string, focus?: boolean) => void
	resize: (id: string, width: number, height: number) => boolean
	update: (id: string, settings: Partial<Pick<BodyLayer, 'name' | 'visible' | 'contrast' | 'opacity'>>) => void
	reorder: (from: number, to: number) => void
}
export type BodyTattooState = {
	aiming: boolean
	busy: boolean
	selected: boolean
	draft: 'new' | 'fit' | 'pickup' | null
	canApply: boolean
	hasTattoos: boolean
	layers: BodyLayer[]
	selectedLayerId: string | null
	uvLayers: readonly BodyUvLayer[]
	measurement?: { stage: 1 | 2 | 3; cm?: number }
}
type BodyTattoo = { mesh: Mesh; pose: BodyTattooPose; layer?: BodyLayer; image?: string }
type TattooGesture = {
	pointerId: number
	kind: 'resize' | 'rotate' | 'move'
	handle?: TransformHandleId
	initial: BodyTattooPose
	start: Vector3
	plane: Plane
}
const bodyFiles: Record<BodyVariant, string> = { male: 'body-male.glb', female: 'body.glb' }
const maximumTattooSize = .8
const hairRenderOrder = 1100
type LoadedBody = {
	group: Group
	skin: Mesh
	hair?: Mesh
	accessories: Object3D[]
	measurements: BodyMeasurementProfile
	applied: BodyMeasurements
}
// Linear RGB gains calibrated against the reference arm under the default studio light.
const skinColorGain: Record<BodyVariant, [number, number, number]> = {
	male: [1.16, 1.30, 1.37],
	female: [.68, .69, .72],
}
const bodyTargets: Record<BodyView, [number, number, number]> = {
	Overview: [0, .83, .08], 'Face detail': [0, 1.55, .035], 'Hand detail': [.49, .94, .26], 'Right hand detail': [-.49, .94, .26], 'Forearm zone': [.39, 1.09, .14],
	'Shoulder detail': [.17, 1.34, .03], 'Back detail': [0, 1.23, -.07], 'Shin detail': [.15, .34, .07],
}

function createBodyLighting() {
	const lights = new Group()
	lights.add(new HemisphereLight(0xfff8f0, 0xa7a6af, 1.0))
	const key = new RectAreaLight(0xfff7ef, 3.8, 2.8, 2.6)
	key.position.set(1.34, 2.03, 2.12)
	key.lookAt(0, .95, 0)
	const fill = new RectAreaLight(0xf3f6ff, 2.05, 2.6, 2.7)
	fill.position.set(-1.6, 1.3, 1.7)
	fill.lookAt(0, .85, 0)
	const rim = new DirectionalLight(0xf2f4ff, .67)
	rim.position.set(-.7, 1.75, -2.4)
	lights.add(key, fill, rim)
	return lights
}

function addSkinScattering(material: MeshStandardMaterial) {
	// Approximate shallow scattering at grazing angles using the smooth skin normal.
	// This leaves local texture normals and ink blending in their existing passes.
	material.onBeforeCompile = shader => {
		shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `
			#include <lights_fragment_end>
			vec3 skinScatter = vec3(0.0);
			#if NUM_RECT_AREA_LIGHTS > 0
				vec3 skinToLight;
				float skinFacing;
				float skinEdge;
				float skinLightArea;
				#pragma unroll_loop_start
				for ( int i = 0; i < NUM_RECT_AREA_LIGHTS; i ++ ) {
					skinToLight = rectAreaLights[i].position - geometryPosition;
					skinFacing = dot(nonPerturbedNormal, normalize(skinToLight));
					skinEdge = smoothstep(-0.36, 0.04, skinFacing) * (1.0 - smoothstep(0.05, 0.65, skinFacing));
					skinLightArea = 4.0 * length(cross(rectAreaLights[i].halfWidth, rectAreaLights[i].halfHeight));
					skinScatter += rectAreaLights[i].color * skinEdge * skinLightArea / (dot(skinToLight, skinToLight) + skinLightArea);
				}
				#pragma unroll_loop_end
			#endif
			reflectedLight.directDiffuse += min(skinScatter, vec3(1.0))
				* material.diffuseColor * vec3(0.080, 0.043, 0.030);
		`)
	}
}

function handBounds(skin: Mesh, side: number) {
	const geometry = skin.geometry
	geometry.computeBoundingBox()
	const reach = side > 0 ? geometry.boundingBox!.max.x : -geometry.boundingBox!.min.x
	const positions = geometry.getAttribute('position')
	const bounds = new Box3()
	const vertex = new Vector3()
	for (let i = 0; i < positions.count; i++) {
		vertex.fromBufferAttribute(positions, i)
		// Include the wrist and finger tips. The source bodies share the same pose.
		if (side * vertex.x > reach * .77 && vertex.y < 1.045) bounds.expandByPoint(vertex)
	}
	return bounds
}

function disposeModel(root: Object3D) {
	const textures = new Set<Texture>()
	root.traverse(node => {
		if (!(node instanceof Mesh)) return
		node.geometry.dispose()
		for (const material of [node.material].flat()) {
			for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value)
			material.dispose()
		}
	})
	textures.forEach(texture => {
		texture.dispose()
		if (typeof ImageBitmap !== 'undefined' && texture.source.data instanceof ImageBitmap) texture.source.data.close()
	})
}

export function createBodyStudy(editor: Editor, onReady: (skin: Mesh) => void, onError: () => void, onTattooState: (state: BodyTattooState) => void) {
	const renderer = editor.renderer
	const host = renderer.domElement
	const scene = new Group()
	scene.visible = false
	const lights = createBodyLighting()
	scene.add(lights)
	editor.previewScene.add(scene)
	const camera = new PerspectiveCamera(38, 1, .008, 15)
	const guides = new Group()
	scene.add(guides)
	const marker = new PlacementCursorArrow(guides, camera)
	const orbit = new OrbitControls(camera, renderer.domElement)
	editor.bodyStudyControls = orbit
	orbit.enablePan = true
	orbit.screenSpacePanning = true
	orbit.minDistance = .08
	orbit.maxDistance = 8
	let body: Group | undefined
	let visibleModel: LoadedBody | undefined
	let hair: Mesh | undefined
	let skin: Mesh | undefined
	let sizingPreview = false
	let stamp: CanvasTexture | undefined
	let selected: BodyTattoo | undefined
	let mapSelected = false
	let draft: { tattoo: BodyTattoo; original?: BodyTattooPose; mode: NonNullable<BodyTattooState['draft']> } | undefined
	let placementValid = true
	let detachedPreview: Mesh<PlaneGeometry, MeshBasicMaterial> | undefined
	let wireframe: WrappedMeshWireframeOverlay | undefined
	let widget: TransformWidget | undefined
	let gesture: TattooGesture | undefined
	let queuedMove: PointerEvent | undefined
	let imagePending = false
	const tattooMarkers = new Map<Group, Map<BodyTattoo, Mesh>>()
	let uvLayers = emptyBodyUvLayers
	let tattooRestoreGeneration = 0
	let restoredGroups = new WeakSet<Group>()
	let failedTattooRestores = new WeakMap<Group, SavedBodyTattoo[]>()
	let tattooRestoring = false
	let measure: BodyTattooState['measurement']
	let measurementStart: Intersection | undefined
	const measurementGuide = new Group()
	const measurementPoints = new Points(new BufferGeometry(), new PointsMaterial({ color: 0x60b6ff, size: 8, sizeAttenuation: false, depthTest: false }))
	const measurementLine = new Line(new BufferGeometry(), new LineBasicMaterial({ color: 0x60b6ff, depthTest: false }))
	measurementLine.renderOrder = measurementPoints.renderOrder = hairRenderOrder + 2
	measurementGuide.add(measurementLine, measurementPoints)
	guides.add(measurementGuide)
	let surfaceDistance: SurfaceDistance | undefined
	function drawMeasurement(points: Vector3[], endpoints: Vector3[]) {
		measurementLine.geometry.dispose()
		measurementPoints.geometry.dispose()
		measurementLine.geometry = new BufferGeometry().setFromPoints(points)
		measurementPoints.geometry = new BufferGeometry().setFromPoints(endpoints)
		measurementGuide.visible = Boolean(endpoints.length)
		invalidate()
	}
	measurementGuide.visible = false

	function toggleMeasurement(start: boolean) {
		if (start && (!active || !skin || draft || stamp || tattooRestoring)) return
		measure = start ? { stage: 1 } : undefined
		measurementStart = undefined
		drawMeasurement([], [])
		publishTattooState()
	}
	const publishTattooState = () => onTattooState({
		aiming: Boolean(stamp),
		busy: Boolean(stamp || draft || imagePending || tattooRestoring),
		measurement: measure,
		selected: Boolean(selected),
		draft: draft?.mode ?? null,
		canApply: Boolean(draft && placementValid),
		layers: currentLayers().flatMap(tattoo => tattoo.layer ? [{ ...tattoo.layer, widthCm: tattoo.pose.size.x * 100, heightCm: tattoo.pose.size.y * 100 }] : []),
		selectedLayerId: selected?.layer?.id ?? null,
		hasTattoos: currentLayers().some(tattoo => tattoo.layer?.visible),
		uvLayers,
	})
	let imageRequest = 0
	let disposed = false
	let view: BodyView = 'Overview'
	let active = false
	let needsRender = true
	let drawingWidth = 0
	let drawingHeight = 0
	let pointer: { x: number; y: number } | undefined
	let markerDirty = false
	const invalidate = () => {
		lights.rotation.y = editor.lightsGroup.rotation.y
		markerDirty = true
		needsRender = true
	}
	orbit.addEventListener('change', invalidate)
	orbit.addEventListener('start', editor.pauseAutomaticOrbit)
	orbit.addEventListener('end', editor.pauseAutomaticOrbit)
	editor.invalidateBodyStudy = invalidate
	let requestedVariant: BodyVariant | undefined
	let visibleVariant: BodyVariant | undefined
	function currentLayers() {
		return body && visibleVariant === requestedVariant ? [...(tattooMarkers.get(body)?.keys() ?? [])] : []
	}
	function refreshUvLayers() {
		const layers: BodyUvLayer[] = []
		for (const { mesh, layer } of currentLayers()) {
			if (!layer?.visible || !(mesh.material instanceof MeshBasicMaterial)) continue
			const map = mesh.material.map
			const skinUvs = mesh.geometry.getAttribute('skinUv')?.array
			const sketchUvs = mesh.geometry.getAttribute('uv')?.array
			const image = map?.image
			if (!map || !(image instanceof HTMLCanvasElement) || !(skinUvs instanceof Float32Array) || !(sketchUvs instanceof Float32Array)) continue
			layers.push({ id: layer.id, image, skinUvs, sketchUvs, flipY: map.flipY, opacity: layer.opacity, contrast: layer.contrast })
		}
		uvLayers = layers.length ? layers : emptyBodyUvLayers
	}
	let hairVisible = true
	const models = new Map<BodyVariant, Promise<LoadedBody>>()
	const project = editor.controller.project
	const stopMeasurementSync = project.subscribeBodyMeasurements(() => {
		if (!visibleModel || !visibleVariant) return
		cancelSizePreview()
		const measures = project.getBodyMeasurements()[visibleVariant] ?? visibleModel.measurements.defaults
		applySize(visibleModel, measures)
	})
	editor.bodyStudyFrame = elapsed => {
		if (!active || disposed) return
		if (body && !sizingPreview && !measure && !stamp && !selected && !draft && !imagePending) editor.updateAutomaticOrbit(orbit, elapsed)
		if (!needsRender && drawingWidth === host.width && drawingHeight === host.height) return
		if (editor.sceneFrame) applySceneFrame(camera, editor.sceneFrame)
		else {
			camera.aspect = host.width / Math.max(host.height, 1)
			camera.updateProjectionMatrix()
		}
		drawingWidth = host.width
		drawingHeight = host.height
		if (queuedMove) {
			applyGesture(queuedMove)
			queuedMove = undefined
		}
		widget?.updateBillboards()
		if (markerDirty) {
			markerDirty = false
			updateMarker()
		}
		updateTattooMarkers()
		editor.renderBody(scene, camera)
		needsRender = false
	}
	function focus() {
		const target = new Vector3(...bodyTargets[view])
		if (visibleModel) visibleModel.measurements.warp(visibleModel.applied)(target)
		const handSide = view === 'Hand detail' ? 1 : view === 'Right hand detail' ? -1 : 0
		let span = view === 'Overview' ? 1.86 : view === 'Face detail' ? .30 : .39
		if (visibleModel) span *= visibleModel.measurements.scale(visibleModel.applied)
		if (handSide && skin) {
			const bounds = handBounds(skin, handSide)
			if (!bounds.isEmpty()) {
				bounds.getCenter(target)
				span = bounds.getSize(new Vector3()).length() * 1.15
			}
		}
		const distance = span / (2 * Math.tan(camera.fov * Math.PI / 360))
		orbit.target.copy(target)
		const direction = handSide ? new Vector3(handSide * .75, .24, .65)
			: new Vector3(view === 'Shoulder detail' ? .55 : .12, .04, view === 'Back detail' ? -1 : 1)
		camera.position.copy(target).addScaledVector(direction.normalize(), distance)
		orbit.update()
		invalidate()
	}
	function getModel(variant: BodyVariant) {
		let loading = models.get(variant)
		if (!loading) {
			loading = new GLTFLoader().loadAsync(BASE_URL + 'assets/body/' + bodyFiles[variant]).then(({ scene: model }) => {
				const skin = model.getObjectByName('base')
				if (!(skin instanceof Mesh)) {
					disposeModel(model)
					throw new Error('The body skin mesh is unavailable')
				}
				const measurements = new BodyMeasurementProfile(skin.geometry, variant)
				setBodyUvReferencePositions(skin, measurements.referencePositions)
				skin.geometry.boundsTree = new MeshBVH(skin.geometry, { indirect: true })
				skin.raycast = acceleratedRaycast
				const hairObject = model.getObjectByName('ScalpHair')
				const hair = hairObject instanceof Mesh ? hairObject : undefined
				model.traverse(node => {
					if (!(node instanceof Mesh)) return
					node.castShadow = false
					node.receiveShadow = true
				})
				if (hair) {
					hair.castShadow = true
					// Draw the masked hair after the ink and editing guides. Opaque
					// strands replace the ink, while cutout pixels leave the skin visible.
					hair.renderOrder = hairRenderOrder
					hair.geometry.boundsTree = new MeshBVH(hair.geometry, { indirect: true })
					for (const material of [hair.material].flat()) {
						material.transparent = true
						material.forceSinglePass = true
						material.blending = NoBlending
						material.alphaToCoverage = true
					}
				}
				if (skin.material instanceof MeshStandardMaterial) {
					const [red, green, blue] = skinColorGain[variant]
					skin.material.color.r *= red
					skin.material.color.g *= green
					skin.material.color.b *= blue
					skin.material.roughness = Math.max(skin.material.roughness, .74)
					skin.material.normalScale.multiplyScalar(variant === 'female' ? .54 : 1.08)
					addSkinScattering(skin.material)
					const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
					for (const map of [skin.material.map, skin.material.normalMap, skin.material.roughnessMap]) {
						if (map) map.anisotropy = anisotropy
					}
				}
				if (skin.material instanceof MeshPhysicalMaterial) {
					skin.material.clearcoat *= .45
					skin.material.clearcoatNormalScale.multiplyScalar(.5)
					if (skin.material.clearcoatNormalMap) {
						skin.material.clearcoatNormalMap.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
					}
				}
				return { group: model, skin, hair, measurements, applied: measurements.defaults, accessories: model.children.filter(child => child !== skin) }
			})
			models.set(variant, loading)
		}
		return loading
	}

	async function loadVariant(variant: BodyVariant) {
		if (variant === requestedVariant) return
		cancelSizePreview()
		requestedVariant = variant
		toggleMeasurement(false)
		surfaceDistance = undefined
		refreshUvLayers()
		cancelAction()

		const loading = getModel(variant)
		try {
			const model = await loading
			if (disposed || requestedVariant !== variant) return
			const firstBody = !body
			if (body) scene.remove(body)
			visibleVariant = variant
			visibleModel = model
			body = model.group
			skin = model.skin
			hair = model.hair
			if (hair) hair.visible = hairVisible
			scene.add(body)
			applySize(model, project.getBodyMeasurements()[variant] ?? model.measurements.defaults)
			await restoreTattoos(model, variant)
			if (disposed || requestedVariant !== variant) return
			renderer.shadowMap.needsUpdate = true
			if (firstBody) focus()
			else invalidate()
			refreshUvLayers()
			publishTattooState()
			onReady(skin)
		} catch {
			if (models.get(variant) === loading) models.delete(variant)
			if (!disposed && requestedVariant === variant) {
				requestedVariant = undefined
				onError()
			}
		}
	}

	function changeBodyGeometry(model: LoadedBody, measures: BodyMeasurements, updateProjection: boolean) {
		surfaceDistance = undefined
		if (measure) toggleMeasurement(false)
		model.measurements.apply(measures)
		const scale = model.measurements.scale(measures)
		for (const accessory of model.accessories) accessory.scale.setScalar(scale)
		model.group.updateMatrixWorld(true)
		if (updateProjection) {
			model.skin.geometry.boundsTree?.refit()
			invalidateBodyTattooChart(model.skin, !sameBodyMeasurements(measures, model.measurements.defaults))
		}
		invalidate()
	}

	function cancelSizePreview() {
		if (!sizingPreview || !visibleModel) return
		sizingPreview = false
		changeBodyGeometry(visibleModel, visibleModel.applied, false)
		for (const [tattoo] of tattooMarkers.get(visibleModel.group) ?? []) tattoo.mesh.visible = tattoo.layer?.visible !== false
		updateHairVisibility()
	}

	function applySize(model: LoadedBody, measures: BodyMeasurements) {
		if (sameBodyMeasurements(model.applied, measures)) return true
		if (!model.measurements.supports(measures) || draft || stamp || imagePending) return false
		const mesh = model.skin
		const tree = mesh.geometry.boundsTree
		if (!(tree instanceof MeshBVH)) return false
		const pos = mesh.geometry.getAttribute('position')
		const normals = mesh.geometry.getAttribute('normal')
		const index = mesh.geometry.index
		const bindings = []
		for (const [tattoo] of tattooMarkers.get(model.group) ?? []) {
			const nearest = tree.closestPointToPoint(mesh.worldToLocal(tattoo.pose.point.clone()))
			if (!nearest) return false
			const ids = [0, 1, 2].map(i => index?.getX(nearest.faceIndex * 3 + i) ?? nearest.faceIndex * 3 + i)
			const vertices = ids.map(id => new Vector3().fromBufferAttribute(pos, id))
			const weights = Triangle.getBarycoord(nearest.point, vertices[0], vertices[1], vertices[2], new Vector3())
			if (!weights) return false
			bindings.push({ tattoo, ids, weights })
		}
		changeBodyGeometry(model, measures, true)
		const rebuilt: { tattoo: BodyTattoo; pose: BodyTattooPose; projection: NonNullable<ReturnType<typeof projectBodyTattoo>> }[] = []
		const normalTransform = new Matrix3().getNormalMatrix(mesh.matrixWorld)
		for (const { tattoo, ids, weights } of bindings) {
			const point = new Vector3(), normal = new Vector3(), tmp = new Vector3()
			for (let j = 0; j < 3; j++) {
				point.addScaledVector(tmp.fromBufferAttribute(pos, ids[j]), weights.getComponent(j))
				normal.addScaledVector(tmp.fromBufferAttribute(normals, ids[j]), weights.getComponent(j))
			}
			normal.applyNormalMatrix(normalTransform)
			const priorNormal = new Vector3(0, 0, 1).applyQuaternion(tattoo.pose.orientation)
			const orientation = new Quaternion().setFromUnitVectors(priorNormal, normal).multiply(tattoo.pose.orientation)
			const pose = { point: mesh.localToWorld(point), orientation, size: tattoo.pose.size }
			const projection = projectBodyTattoo(mesh, tree, pose)
			if (!projection || projection.size.distanceTo(pose.size) > .00001) {
				projection?.geometry.dispose()
				for (const item of rebuilt) item.projection.geometry.dispose()
				changeBodyGeometry(model, model.applied, true)
				return false
			}
			rebuilt.push({ tattoo, pose, projection })
		}
		for (const { tattoo, pose, projection } of rebuilt) {
			tattoo.mesh.geometry.dispose()
			tattoo.mesh.geometry = projection.geometry
			tattoo.pose = pose
		}
		model.applied = { ...measures }
		updateHairVisibility()
		refreshUvLayers()
		publishTattooState()
		return true
	}

	const ray = new Raycaster()
	const visibilityRay = new Raycaster()
	visibilityRay.firstHitOnly = true
	const cursor = new Vector2()
	function rayAt(x: number, y: number) {
		if (!active || sizingPreview || !skin || visibleVariant !== requestedVariant) return
		const rect = host.getBoundingClientRect()
		if (!rect.width || !rect.height || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return
		cursor.set(2 * (x - rect.left) / rect.width - 1, 1 - 2 * (y - rect.top) / rect.height)
		camera.updateMatrixWorld()
		ray.setFromCamera(cursor, camera)
		return ray
	}

	function hitSkin(x: number, y: number) {
		if (!rayAt(x, y) || !skin) return
		skin.updateWorldMatrix(true, false)
		ray.firstHitOnly = true
		return ray.intersectObject(skin, false)[0]
	}

	const markerPosition = new Vector3()
	const cameraDirection = new Vector3()
	const markerNormal = new Vector3()
	const localZ = new Vector3(0, 0, 1)
	function updateTattooMarkers() {
		if (!body || !skin) return
		camera.updateMatrixWorld()
		for (const [tattoo, anchor] of tattooMarkers.get(body) ?? []) {
			anchor.visible = false
			anchor.position.copy(tattoo.pose.point)
			const highlighted = mapSelected && selected === tattoo
			if (sizingPreview || !tattoo.layer?.visible || draft || stamp ||
				(!highlighted && (!editor.reactBridge.state.widgetsVisible || selected))) continue
			cameraDirection.copy(camera.position).sub(tattoo.pose.point).normalize()
			markerNormal.copy(localZ).applyQuaternion(tattoo.pose.orientation)
			if (markerNormal.dot(cameraDirection) <= .06) continue
			// Occlude the complete marker by its anchor, so the skin cannot slice its rim.
			visibilityRay.set(camera.position, cameraDirection.negate())
			const first = visibilityRay.intersectObject(skin, false)[0]
			if (first && first.distance + .002 < camera.position.distanceTo(tattoo.pose.point)) continue
			anchor.scale.setScalar(computeProjectedWidgetScale(camera, anchor.position))
			anchor.visible = true
		}
	}

	const hairBounds = new Box3()
	const inverseHair = new Matrix4()
	const hairTestPoint = new Vector3()
	function sketchReachesHair() {
		const tree = hair?.geometry.boundsTree
		const tattoo = draft?.tattoo ?? selected
		if (!hair || !(tree instanceof MeshBVH) || !tattoo) return false
		const geometry = tattoo.mesh.geometry
		const margin = .028
		hair.updateWorldMatrix(true, false)
		const bounds = tree.getBoundingBox(hairBounds).expandByScalar(margin)
		inverseHair.copy(hair.matrixWorld).invert()
		geometry.computeBoundingBox()
		if (!geometry.boundingBox?.clone().applyMatrix4(inverseHair).intersectsBox(bounds)) return false
		const vertices = geometry.getAttribute('position')
		const step = Math.max(1, Math.floor(vertices.count / 1500))
		for (let i = 0; i < vertices.count; i += step) {
			hairTestPoint.fromBufferAttribute(vertices, i).applyMatrix4(inverseHair)
			if (bounds.containsPoint(hairTestPoint) && tree.closestPointToPoint(hairTestPoint, undefined, 0, margin)) return true
		}
		return false
	}

	function updateHairVisibility() {
		if (!hair) return
		const visible = hairVisible && !sketchReachesHair()
		if (hair.visible === visible) return
		hair.visible = visible
		renderer.shadowMap.needsUpdate = true
		invalidate()
	}

	function rebuildTattoo(tattoo: BodyTattoo, pose: BodyTattooPose, resizing = false, exact = false) {
		const tree = skin?.geometry.boundsTree
		if (!skin || !(tree instanceof MeshBVH)) return false
		const projected = projectBodyTattoo(skin, tree, pose)
		if (!projected) return false
		if (exact && projected.size.distanceTo(pose.size) > 1e-5) {
			projected.geometry.dispose()
			return false
		}
		const current = tattoo.pose.size
		const growing = pose.size.x >= current.x - 1e-6 && pose.size.y >= current.y - 1e-6
		if (resizing && growing && (projected.size.x < current.x - 1e-6 || projected.size.y < current.y - 1e-6)) {
			// The already applied footprint still fits. Keep it when a larger request
			// would otherwise fall back to a smaller candidate.
			projected.geometry.dispose()
			return true
		}
		pose = { ...pose, size: projected.size }
		tattoo.mesh.geometry.dispose()
		tattoo.mesh.geometry = projected.geometry
		tattoo.pose = pose
		updateHairVisibility()
		if (detachedPreview) updateDetachedPreview(pose)
		else wireframe?.refresh()
		if (widget) {
			widget.getGroup().position.copy(pose.point)
			widget.getGroup().quaternion.copy(pose.orientation)
			widget.updateBounds(pose.size.clone().multiplyScalar(.5))
		}
		invalidate()
		return true
	}

	function setPlacementValid(valid: boolean) {
		if (placementValid === valid) return
		placementValid = valid
		wireframe?.setPlacementValid(valid)
		publishTattooState()
		invalidate()
	}

	function updateDetachedPreview({ point, orientation, size }: BodyTattooPose) {
		if (!detachedPreview) return
		detachedPreview.quaternion.copy(orientation)
		detachedPreview.position.copy(point)
		detachedPreview.scale.set(size.x, size.y, 1)
		wireframe?.syncTransform()
	}

	function editTattoo(tattoo: BodyTattoo, mode: NonNullable<BodyTattooState['draft']>) {
		draft = { tattoo, mode, original: mode === 'new' ? undefined : tattoo.pose }
		const { point, orientation, size } = tattoo.pose
		widget = new TransformWidget(point, orientation, size.clone().multiplyScalar(.5), editor, {
			parent: guides, camera, rotateOffset: Math.max(.018, size.y * .18),
		})
		if (mode !== 'fit' && tattoo.mesh.material instanceof MeshBasicMaterial && tattoo.mesh.material.map) {
			// A draft shows the full source in its transform frame. The final projected
			// mesh is still recomputed during edits and is revealed on Apply.
			const density = 8 / Math.max(size.x, size.y)
			const geometry = new PlaneGeometry(1, 1, Math.max(2, Math.round(size.x * density)), Math.max(2, Math.round(size.y * density)))
			detachedPreview = RegionMeshFactory.createMeshFromGeometry(geometry, tattoo.mesh.material.map)
			detachedPreview.material.depthWrite = false
			if (tattoo.layer) {
				RegionMeshFactory.setContrast(detachedPreview, tattoo.layer.contrast)
				RegionMeshFactory.setOpacity(detachedPreview, tattoo.layer.opacity)
			}
			guides.add(detachedPreview)
			tattoo.mesh.visible = false
			updateDetachedPreview(tattoo.pose)
			wireframe = new WrappedMeshWireframeOverlay(detachedPreview, guides)
		} else {
			wireframe = new WrappedMeshWireframeOverlay(tattoo.mesh, guides, true)
		}
		placementValid = true
		wireframe.setPlacementValid(true)
		updateHairVisibility()
		publishTattooState()
		invalidate()
	}

	function finishGesture() {
		if (!gesture) return
		if (host.hasPointerCapture(gesture.pointerId)) host.releasePointerCapture(gesture.pointerId)
		gesture = undefined
		queuedMove = undefined
		widget?.setBodyDragging(false)
		orbit.enabled = active
		// The preview retains its last valid surface when a drag leaves the model.
		setPlacementValid(true)
	}

	function closeTattooEditor(keepSelection = false) {
		finishGesture()
		wireframe?.destroy()
		widget?.destroy()
		if (detachedPreview) {
			detachedPreview.removeFromParent()
			detachedPreview.geometry.dispose()
			detachedPreview.material.dispose()
			detachedPreview = undefined
			if (draft) draft.tattoo.mesh.visible = true
		}
		wireframe = undefined
		widget = undefined
		draft = undefined
		if (!keepSelection) selected = undefined
		updateHairVisibility()
		publishTattooState()
		invalidate()
	}

	function disposeTattoo(tattoo: BodyTattoo) {
		const { mesh } = tattoo
		mesh.removeFromParent()
		mesh.geometry.dispose()
		if (mesh.material instanceof MeshBasicMaterial) {
			mesh.material.map?.dispose()
			mesh.material.dispose()
		}
	}

	function cancelAction() {
		++imageRequest
		imagePending = false
		stamp?.dispose()
		stamp = undefined
		if (draft?.original) rebuildTattoo(draft.tattoo, draft.original)
		else if (draft) disposeTattoo(draft.tattoo)
		closeTattooEditor()
	}

	function createDecal(geometry: Mesh['geometry'], texture: Texture) {
		const decal = RegionMeshFactory.createMeshFromGeometry(geometry, texture)
		decal.material.depthTest = true
		decal.material.depthWrite = false
		decal.material.polygonOffsetFactor = -4
		decal.material.polygonOffsetUnits = -4
		decal.renderOrder = 1
		return decal
	}

	function thumbnailFor(source: HTMLCanvasElement) {
		const canvas = document.createElement('canvas')
		canvas.width = canvas.height = 64
		const scale = 64 / Math.max(source.width, source.height)
		const width = source.width * scale, height = source.height * scale
		canvas.getContext('2d')?.drawImage(source, (64 - width) / 2, (64 - height) / 2, width, height)
		return canvas.toDataURL('image/webp')
	}

	function createAnchor(group: Group) {
		const anchor = new Mesh(new PlaneGeometry(SELECT_MARKER_DIAMETER, SELECT_MARKER_DIAMETER), glassMarkerMaterial(0x4a90e2))
		anchor.name = 'BodyTattooMarker'
		anchor.frustumCulled = false
		anchor.renderOrder = hairRenderOrder + 1
		group.add(anchor)
		return anchor
	}

	function storeTattoos(notify = true) {
		if (!visibleVariant || visibleVariant !== requestedVariant || !body || !restoredGroups.has(body)) return
		const layers = currentLayers().flatMap(({ layer, image, pose, mesh }) => {
			if (!layer || !image) return []
			const committed = draft?.tattoo.mesh === mesh && draft.original ? draft.original : pose
			const { id, name, visible, contrast, opacity } = layer
			return [{ id, name, visible, contrast, opacity, image, point: committed.point.toArray(),
				orientation: committed.orientation.toArray(), size: committed.size.toArray() }]
		})
		const unprojected = failedTattooRestores.get(body) ?? []
		project.bodyTattoos = { ...project.bodyTattoos, [visibleVariant]: [...layers, ...unprojected] }
		if (notify) project.notifyChanged()
	}

	async function loadSavedTattoo(skin: Mesh, entry: SavedBodyTattoo): Promise<BodyTattoo | undefined> {
		const tree = skin.geometry.boundsTree
		if (!(tree instanceof MeshBVH)) return
		const image = new Image()
		image.src = entry.image
		await image.decode()
		const canvas = document.createElement('canvas')
		const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight))
		canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
		canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
		canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
		const pose = { point: new Vector3().fromArray(entry.point), orientation: new Quaternion().fromArray(entry.orientation).normalize(), size: new Vector2().fromArray(entry.size) }
		const projection = projectBodyTattoo(skin, tree, pose)
		if (!projection) return
		const texture = new CanvasTexture(canvas)
		texture.colorSpace = SRGBColorSpace
		const mesh = createDecal(projection.geometry, texture)
		const { id, name, visible, contrast, opacity } = entry
		RegionMeshFactory.setContrast(mesh, contrast)
		RegionMeshFactory.setOpacity(mesh, opacity)
		mesh.visible = visible
		return { mesh, image: entry.image, pose: { ...pose, size: projection.size },
			layer: { kind: 'body', id, name, visible, contrast, opacity, stackIndex: 0, thumbnail: thumbnailFor(canvas) } }
	}

	async function restoreTattoos(model: LoadedBody, variant: BodyVariant) {
		if (restoredGroups.has(model.group)) return
		const generation = tattooRestoreGeneration
		const entries = project.bodyTattoos[variant] ?? []
		if (!entries.length) {
			restoredGroups.add(model.group)
			return
		}
		tattooRestoring = true
		publishTattooState()
		try {
			const results = await Promise.allSettled(entries.map(entry => loadSavedTattoo(model.skin, entry)))
			const saved = results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : [])
			if (generation !== tattooRestoreGeneration || disposed || restoredGroups.has(model.group)) {
				for (const tattoo of saved) disposeTattoo(tattoo)
				return
			}
			failedTattooRestores.set(model.group, entries.filter((_, index) => {
				const result = results[index]
				return result.status !== 'fulfilled' || !result.value
			}))
			const markers = new Map<BodyTattoo, Mesh>()
			for (const tattoo of saved) {
				model.group.add(tattoo.mesh)
				markers.set(tattoo, createAnchor(model.group))
			}
			tattooMarkers.set(model.group, markers)
			syncLayerOrder(markers)
			restoredGroups.add(model.group)
		} finally {
			if (generation === tattooRestoreGeneration) {
				tattooRestoring = false
				refreshUvLayers()
				publishTattooState()
				invalidate()
			}
		}
	}

	function clearTattoos() {
		++tattooRestoreGeneration
		tattooRestoring = false
		cancelAction()
		for (const entries of tattooMarkers.values()) {
			for (const [tattoo, anchor] of entries) {
				disposeTattoo(tattoo)
				anchor.removeFromParent()
				anchor.geometry.dispose()
				for (const material of [anchor.material].flat()) material.dispose()
			}
		}
		restoredGroups = new WeakSet<Group>()
		failedTattooRestores = new WeakMap<Group, SavedBodyTattoo[]>()
		tattooMarkers.clear()
		refreshUvLayers()
		publishTattooState()
	}

	editor.bodyVariant = () => visibleVariant === requestedVariant ? visibleVariant : undefined
	editor.bodyCurrentMeasurements = () => visibleModel?.applied
	editor.makeBodyComparison = async (file: ProjectFile, variant: BodyVariant): Promise<VariantScene> => {
		const model = await getModel(variant)
		if (disposed) throw new Error('The body model is unavailable')
		const clone = model.group.clone(false)
		const skin = model.skin.clone()
		const geometry = model.skin.geometry.clone()
		skin.geometry = geometry
		const measures = file.bodyMeasurements?.[variant] ?? model.measurements.defaults
		model.measurements.apply(measures, geometry)
		invalidateBodyTattooChart(skin, !sameBodyMeasurements(measures, model.measurements.defaults))
		geometry.boundsTree = new MeshBVH(geometry, { indirect: true })
		clone.add(skin)
		const scale = model.measurements.scale(measures)
		for (const accessory of model.accessories) {
			const copy = accessory.clone()
			copy.scale.setScalar(scale)
			if (accessory === model.hair) copy.visible = hairVisible
			clone.add(copy)
		}
		const group = new Group()
		const comparisonLights = createBodyLighting()
		comparisonLights.rotation.y = editor.lightsGroup.rotation.y
		group.add(comparisonLights, clone)
		group.updateMatrixWorld(true)
		const tattoos: BodyTattoo[] = []
		const release = () => {
			group.removeFromParent()
			geometry.dispose()
			for (const tattoo of tattoos) disposeTattoo(tattoo)
		}
		try {
			for (const entry of file.bodyTattoos?.[variant] ?? []) {
				if (!entry.visible) continue
				const tattoo = await loadSavedTattoo(skin, entry)
				if (!tattoo) continue
				tattoo.mesh.renderOrder = 1 + tattoos.length * .001
				clone.add(tattoo.mesh)
				tattoos.push(tattoo)
			}
			group.visible = false
			editor.previewScene.add(group)
			return { group, bounds: new Box3().setFromObject(skin), dispose: release }
		} catch (error) {
			release()
			throw error
		}
	}
	editor.clearBodyTattoos = clearTattoos
	editor.restoreBodyTattoos = async () => {
		if (visibleModel && visibleVariant) await restoreTattoos(visibleModel, visibleVariant)
	}

	function confirmDraft() {
		if (!active || !body || !draft || !placementValid) return
		if (!draft.original) {
			const entries = tattooMarkers.get(body) ?? new Map<BodyTattoo, Mesh>()
			const { tattoo } = draft
			const layer: BodyLayer = { kind: 'body', id: uuid(), name: '', visible: true, stackIndex: entries.size, contrast: 1, opacity: 1 }
			const source = (tattoo.mesh.material as MeshBasicMaterial).map?.image
			if (!(source instanceof HTMLCanvasElement)) return
			tattoo.image = source.toDataURL('image/png')
			layer.thumbnail = thumbnailFor(source)
			tattoo.layer = layer
			entries.set(tattoo, createAnchor(body))
			tattooMarkers.set(body, entries)
			syncLayerOrder(entries)
		}
		refreshUvLayers()
		closeTattooEditor()
		storeTattoos()
	}

	function syncLayerOrder(entries: Map<BodyTattoo, Mesh>) {
		let index = 0
		for (const tattoo of entries.keys()) {
			if (tattoo.layer) tattoo.layer.stackIndex = index
			tattoo.mesh.renderOrder = 1 + ++index / (entries.size + 1)
		}
	}

	function deleteTattoo() {
		if (!body || !selected) return
		const tattoo = selected
		const entries = tattooMarkers.get(body)
		const anchor = entries?.get(tattoo)
		if (anchor) {
			anchor.removeFromParent()
			anchor.geometry.dispose()
			for (const material of [anchor.material].flat()) material.dispose()
			entries?.delete(tattoo)
			if (entries) syncLayerOrder(entries)
		}
		refreshUvLayers()
		closeTattooEditor()
		disposeTattoo(tattoo)
		storeTattoos()
	}

	editor.confirmBodyTattoo = confirmDraft
	editor.cancelBodyTattoo = cancelAction
	editor.deleteBodyTattoo = deleteTattoo
	editor.toggleBodyTattooFitting = () => {
		if (!selected) return
		if (draft?.mode === 'fit') {
			refreshUvLayers()
			closeTattooEditor(true)
			storeTattoos()
		}
		else if (!draft) editTattoo(selected, 'fit')
	}
	editor.pickUpBodyTattoo = () => {
		if (selected && !draft) editTattoo(selected, 'pickup')
	}
	editor.bodyLayers = {
		select(id, focusLayer) {
			if (!active || draft || stamp || imagePending || tattooRestoring) return
			selected = currentLayers().find(tattoo => tattoo.layer?.id === id && tattoo.layer.visible)
			mapSelected = Boolean(selected && focusLayer)
			if (selected && focusLayer) {
				const { point, orientation, size } = selected.pose
				const distance = Math.max(size.x, size.y, .07) * 2.6
				const direction = new Vector3(0, 0, 1).applyQuaternion(orientation)
				orbit.target.copy(point)
				camera.position.copy(point).addScaledVector(direction, distance)
				editor.pauseAutomaticOrbit()
				orbit.update()
			}
			updateHairVisibility()
			publishTattooState()
			invalidate()
		},
		resize(id, width, height) {
			if (!active || draft || stamp || imagePending || tattooRestoring || sizingPreview) return false
			const size = new Vector2(width / 100, height / 100)
			if (![size.x, size.y].every(value => value >= .012 && value <= maximumTattooSize)) return false
			const tattoo = currentLayers().find(item => item.layer?.id === id)
			if (!tattoo || !rebuildTattoo(tattoo, { ...tattoo.pose, size }, false, true)) return false
			storeTattoos()
			refreshUvLayers()
			publishTattooState()
			return true
		},
		update(id, settings) {
			if (!active) return
			const tattoo = currentLayers().find(tattoo => tattoo.layer?.id === id)
			if (!tattoo?.layer || (draft && settings.visible !== undefined)) return
			Object.assign(tattoo.layer, settings)
			if (settings.name !== undefined) tattoo.layer.name = settings.name.trim().slice(0, 80)
			if (settings.visible !== undefined) {
				tattoo.mesh.visible = settings.visible
				if (!settings.visible && selected === tattoo) selected = undefined
				updateHairVisibility()
			}
			RegionMeshFactory.setContrast(tattoo.mesh, tattoo.layer.contrast)
			RegionMeshFactory.setOpacity(tattoo.mesh, tattoo.layer.opacity)
			if (detachedPreview && draft?.tattoo === tattoo) {
				RegionMeshFactory.setContrast(detachedPreview, tattoo.layer.contrast)
				RegionMeshFactory.setOpacity(detachedPreview, tattoo.layer.opacity)
			}
			if (settings.visible !== undefined || settings.contrast !== undefined || settings.opacity !== undefined) refreshUvLayers()
			storeTattoos()
			publishTattooState()
			invalidate()
		},
		reorder(from, to) {
			if (!active || !body || visibleVariant !== requestedVariant) return
			const entries = [...(tattooMarkers.get(body) ?? [])]
			if (!entries[from] || !entries[to]) return
			const [entry] = entries.splice(from, 1)
			entries.splice(to, 0, entry)
			const reordered = new Map(entries)
			tattooMarkers.set(body, reordered)
			syncLayerOrder(reordered)
			storeTattoos()
			refreshUvLayers()
			publishTattooState()
			invalidate()
		},
	}

	const normalMatrix = new Matrix3()
	const placementNormal = new Vector3()
	function updateMarker() {
		const hit = stamp && pointer && !editor.keyboardHandler.spacePanActive ? hitSkin(pointer.x, pointer.y) : undefined
		if (!hit?.face || !skin) {
			marker.hide()
			return
		}
		placementNormal.copy(hit.normal ?? hit.face.normal).applyNormalMatrix(normalMatrix.getNormalMatrix(skin.matrixWorld))
		marker.update(hit.point, placementNormal)
	}

	const handleSigns = { ...CORNER_HANDLE_SIGNS, ...EDGE_HANDLE_SIGNS }
	const dragPoint = new Vector3()
	function beginGesture(event: PointerEvent) {
		if (!draft || !widget || !rayAt(event.clientX, event.clientY)) return false
		const group = widget.getGroup()
		group.updateWorldMatrix(true, true)
		const hits = ray.intersectObjects(widget.getColliders(), false)
		let handleHit: (typeof hits)[number] | undefined
		let handleDistance = Infinity
		for (const entry of hits) {
			if (entry.object.userData.isBodyCollider) continue
			const distance = ray.ray.distanceSqToPoint(entry.object.getWorldPosition(dragPoint))
			if (distance < handleDistance) {
				handleDistance = distance
				handleHit = entry
			}
		}
		const hit = handleHit ?? hits[0]
		if (!hit) return false
		const handle = widget.getHandleHitResult(hit.object, hit)
		if (!handle) return false
		const initial = draft.tattoo.pose
		const normal = new Vector3(0, 0, 1).applyQuaternion(initial.orientation)
		const plane = new Plane().setFromNormalAndCoplanarPoint(normal, initial.point)
		if (!ray.ray.intersectPlane(plane, dragPoint)) return false
		const start = dragPoint.clone().sub(initial.point).applyQuaternion(initial.orientation.clone().invert())
		const kind = handle.type === HitResultType.RotateHandle ? 'rotate' : handle.type === HitResultType.ResizeHandle ? 'resize' : 'move'
		gesture = { pointerId: event.pointerId, kind, handle: handle.handleType, initial, start, plane }
		orbit.enabled = false
		host.setPointerCapture(event.pointerId)
		widget.setBodyDragging(kind === 'move')
		invalidate()
		return true
	}

	function applyGesture(event: PointerEvent) {
		if (!gesture || !draft || !skin) return
		if (!rayAt(event.clientX, event.clientY)) return setPlacementValid(false)
		const { initial, kind, start, plane, handle } = gesture
		const pose = { ...initial }
		if (kind === 'move') {
			const hit = hitSkin(event.clientX, event.clientY)
			if (!hit?.face) return setPlacementValid(false)
			const normal = placementNormal.copy(hit.normal ?? hit.face.normal).applyNormalMatrix(normalMatrix.getNormalMatrix(skin.matrixWorld))
			const originalNormal = new Vector3(0, 0, 1).applyQuaternion(initial.orientation)
			pose.orientation = new Quaternion().setFromUnitVectors(originalNormal, normal).multiply(initial.orientation)
			const offset = start.clone().applyQuaternion(pose.orientation)
			const target = hit.point.clone().sub(offset).project(camera)
			// Reproject the offset center back onto the model before moving the patch.
			const rect = host.getBoundingClientRect()
			const centerHit = hitSkin(rect.left + (target.x + 1) * rect.width / 2, rect.top + (1 - target.y) * rect.height / 2)
			pose.point = centerHit?.point ?? hit.point
			if (centerHit?.face) {
				normal.copy(centerHit.normal ?? centerHit.face.normal).applyNormalMatrix(normalMatrix)
				pose.orientation.setFromUnitVectors(originalNormal, normal).multiply(initial.orientation)
			}
		} else {
			if (!ray.ray.intersectPlane(plane, dragPoint)) return setPlacementValid(false)
			dragPoint.sub(initial.point).applyQuaternion(initial.orientation.clone().invert())
			if (kind === 'rotate') {
				const angle = Math.atan2(dragPoint.y, dragPoint.x) - Math.atan2(start.y, start.x)
				pose.orientation = initial.orientation.clone().multiply(new Quaternion().setFromAxisAngle(localZ, angle))
			} else if (handle) {
				const { uSign, vSign } = handleSigns[handle]
				let width = initial.size.x + (dragPoint.x - start.x) * uSign * 2
				let height = initial.size.y + (dragPoint.y - start.y) * vSign * 2
				if (uSign && vSign) {
					const scale = Math.max(.012 / Math.min(initial.size.x, initial.size.y),
						Math.min(maximumTattooSize / Math.max(initial.size.x, initial.size.y),
							(width * initial.size.x + height * initial.size.y) / initial.size.lengthSq()))
					width = initial.size.x * scale
					height = initial.size.y * scale
				}
				pose.size = new Vector2(Math.max(.012, Math.min(maximumTattooSize, width)), Math.max(.012, Math.min(maximumTattooSize, height)))
			}
		}
		setPlacementValid(rebuildTattoo(draft.tattoo, pose, kind === 'resize'))
	}

	const move = (event: PointerEvent) => {
		pointer = { x: event.clientX, y: event.clientY }
		if (gesture?.pointerId === event.pointerId) {
			queuedMove = event
			event.stopImmediatePropagation()
			invalidate()
		} else if (stamp) invalidate()
	}
	const leave = () => {
		pointer = undefined
		if (stamp) invalidate()
	}
	let down: PointerEvent | undefined
	const start = (event: PointerEvent) => {
		if (!active || sizingPreview || tattooRestoring) return
		const primary = event.button === 0 && !editor.keyboardHandler.spacePanActive && !event.ctrlKey && !event.metaKey && !event.shiftKey
		down = primary ? event : undefined
		if (primary && beginGesture(event)) {
			down = undefined
			host.focus({ preventScroll: true })
			event.stopImmediatePropagation()
		}
		move(event)
	}
	function cancelPointer(event: PointerEvent) {
		if (gesture?.pointerId === event.pointerId) finishGesture()
		down = undefined
		leave()
	}
	const place = (event: PointerEvent) => {
		if (gesture?.pointerId === event.pointerId) {
			if (queuedMove) applyGesture(queuedMove)
			finishGesture()
			event.stopImmediatePropagation()
			return
		}
		if (!active || sizingPreview || visibleVariant !== requestedVariant || draft || !down || down.pointerId !== event.pointerId || event.button !== 0) return
		const travel = Math.hypot(down.clientX - event.clientX, down.clientY - event.clientY)
		down = undefined
		if (travel > 4 || !skin || !body) return
		if (measure) {
			const hit = hitSkin(event.clientX, event.clientY)
			if (!hit?.face) return
			if (!measurementStart || measure.stage !== 2) {
				measurementStart = hit
				measure = { stage: 2 }
				drawMeasurement([], [hit.point])
			} else {
				surfaceDistance ??= new SurfaceDistance(skin)
				const result = surfaceDistance.between(measurementStart, hit)
				measure = { stage: 3, cm: result && result.distance * 100 }
				drawMeasurement(result?.points ?? [], [measurementStart.point, hit.point])
			}
			publishTattooState()
			return
		}
		if (!stamp && rayAt(event.clientX, event.clientY)) {
			const rect = host.getBoundingClientRect()
			let closest = Infinity
			let selection: BodyTattoo | undefined
			for (const [tattoo, anchor] of tattooMarkers.get(body) ?? []) {
				if (!anchor.visible || (selected && mapSelected)) continue
				const projected = anchor.position.clone().project(camera)
				const x = rect.left + (projected.x + 1) * rect.width / 2
				const y = rect.top + (1 - projected.y) * rect.height / 2
				const distance = Math.hypot(event.clientX - x, event.clientY - y)
				const radius = SELECT_MARKER_DIAMETER * anchor.scale.x * camera.projectionMatrix.elements[5] * rect.height /
					(-4 * markerPosition.copy(anchor.position).applyMatrix4(camera.matrixWorldInverse).z)
				if (distance > Math.min(closest, radius + 4)) continue
				closest = distance
				selection = tattoo
			}
			selected = selection
			mapSelected = false
			updateHairVisibility()
			publishTattooState()
			invalidate()
			return
		}
		const hit = hitSkin(event.clientX, event.clientY)
		const tree = skin.geometry.boundsTree
		if (!stamp || !hit?.face || !(tree instanceof MeshBVH)) return
		const normal = placementNormal.copy(hit.normal ?? hit.face.normal).applyNormalMatrix(normalMatrix.getNormalMatrix(skin.matrixWorld))
		const projector = new Object3D()
		projector.position.copy(hit.point)
		projector.lookAt(hit.point.clone().add(normal))
		const aspect = stamp.image.width / stamp.image.height
		const pose = { point: hit.point, orientation: projector.quaternion, size: new Vector2(.10 * Math.min(1, aspect), .10 * Math.min(1, 1 / aspect)) }
		const projected = projectBodyTattoo(skin, tree, pose)
		if (!projected) return
		pose.size = projected.size
		const decal = createDecal(projected.geometry, stamp)
		body.add(decal)
		stamp = undefined
		editTattoo({ mesh: decal, pose }, 'new')
	}
	host.addEventListener('pointerdown', start, true)
	host.addEventListener('pointerup', place, true)
	host.addEventListener('pointermove', move, true)
	host.addEventListener('pointerleave', leave)
	host.addEventListener('pointercancel', cancelPointer, true)

	const captureBody = (shot: PerspectiveCamera) => {
		cancelSizePreview()
		const anchors = [...(body ? tattooMarkers.get(body)?.values() ?? [] : [])]
		guides.visible = false
		for (const anchor of anchors) anchor.visible = false
		if (hair && hair.visible !== hairVisible) {
			hair.visible = hairVisible
			renderer.shadowMap.needsUpdate = true
		}
		try { return editor.captureRender(shot, scene) }
		finally {
			guides.visible = true
			updateHairVisibility()
			updateTattooMarkers()
			invalidate()
		}
	}
	editor.bodyStudyCapture = {
		current: () => body ? captureBody(camera) : Promise.reject(new Error('Body model is unavailable')),
		async views(labels) {
			if (!visibleModel) throw new Error('Body model is unavailable')
			const target = new Vector3(...bodyTargets.Overview)
			visibleModel.measurements.warp(visibleModel.applied)(target)
			const distance = 2.05 * visibleModel.measurements.scale(visibleModel.applied)
				/ (2 * Math.tan(camera.fov * Math.PI / 360) * Math.min(1, host.width / Math.max(host.height, 1)))
			return Promise.all(['Front view', 'Right view', 'Back view', 'Left view'].flatMap((label, index) => {
				if (labels && !labels.includes(label)) return []
				const shot = camera.clone()
				const angle = -index * Math.PI / 2
				shot.position.copy(target).add(new Vector3(Math.sin(angle), 0, Math.cos(angle)).multiplyScalar(distance))
				shot.lookAt(target)
				return [captureBody(shot).then(blob => ({ label, filename: `body-${index + 1}.png`, blob }))]
			}))
		},
	}
	editor.bodyStudyPlacement = (url, shape, cutout) => prepareSketch(url, cutout ? undefined : shape)

	async function prepareSketch(url?: string, shape?: RegionShape) {
		cancelSizePreview()
		cancelAction()
		if (!url || tattooRestoring) return
		if (measure) toggleMeasurement(false)
		const request = imageRequest
		imagePending = true
		publishTattooState()
		const image = new Image()
		image.src = url
		try {
			await image.decode()
		} finally {
			if (request === imageRequest && !disposed) {
				imagePending = false
				publishTattooState()
			}
		}
		if (request !== imageRequest || disposed) return
		const outline = shape && getRegionOutlinePoints(shape.kind, shape.points)
		const xs = outline?.map(point => point.x) ?? [0, 1]
		const ys = outline?.map(point => point.y) ?? [0, 1]
		const left = Math.min(...xs)
		const top = Math.min(...ys)
		const width = (Math.max(...xs) - left) * image.naturalWidth
		const height = (Math.max(...ys) - top) * image.naturalHeight
		if (width <= 0 || height <= 0) return
		const scale = Math.min(1, 1024 / Math.max(width, height))
		const canvas = document.createElement('canvas')
		canvas.width = Math.max(1, Math.round(width * scale))
		canvas.height = Math.max(1, Math.round(height * scale))
		const context = canvas.getContext('2d')!
		if (outline) {
			context.beginPath()
			for (const [index, point] of outline.entries()) {
				const x = (point.x - left) * image.naturalWidth * canvas.width / width
				const y = (point.y - top) * image.naturalHeight * canvas.height / height
				if (index === 0) context.moveTo(x, y)
				else context.lineTo(x, y)
			}
			context.closePath()
			context.clip()
		}
		context.drawImage(image, left * image.naturalWidth, top * image.naturalHeight, width, height, 0, 0, canvas.width, canvas.height)
		stamp = new CanvasTexture(canvas)
		stamp.colorSpace = SRGBColorSpace
		invalidate()
		publishTattooState()
	}

	return {
		loadVariant,
		toggleMeasurement,
		measurementProfile() {
			return visibleVariant === requestedVariant ? visibleModel?.measurements : undefined
		},
		currentMeasurements() {
			return visibleVariant === requestedVariant ? visibleModel?.applied : undefined
		},
		previewSize(measures: BodyMeasurements | null) {
			const model = visibleModel
			if (!measures || !model || visibleVariant !== requestedVariant || draft || stamp || imagePending
				|| !model.measurements.supports(measures) || sameBodyMeasurements(measures, model.applied)) {
				cancelSizePreview()
				return
			}
			sizingPreview = true
			changeBodyGeometry(model, measures, false)
			for (const [tattoo] of tattooMarkers.get(model.group) ?? []) tattoo.mesh.visible = false
			updateTattooMarkers()
		},
		saveSize(measures: BodyMeasurements) {
			cancelSizePreview()
			if (!visibleModel || !visibleVariant || visibleVariant !== requestedVariant || !applySize(visibleModel, measures)) return false
			const next = { ...project.getBodyMeasurements() }
			if (sameBodyMeasurements(measures, visibleModel.measurements.defaults)) delete next[visibleVariant]
			else next[visibleVariant] = visibleModel.applied
			storeTattoos(false)
			project.setBodyMeasurements(next)
			return true
		},
		setActive(value: boolean) {
			active = value
			if (!value) {
				toggleMeasurement(false)
				cancelSizePreview()
				leave()
				cancelAction()
			}
			invalidate()
			orbit.enabled = value
			editor.controls.enabled = !value
		},
		setHairVisible(visible: boolean) {
			hairVisible = visible
			updateHairVisibility()
			},
		show(next: BodyView) {
			if (next === view) return
			view = next
			focus()
		},
		sketch(image?: ProjectImage) {
			return prepareSketch(image?.cutoutUrl || image?.imageUrl)
		},
		dispose() {
			disposed = true
			stopMeasurementSync()
			clearTattoos()
			editor.bodyVariant = undefined
			editor.bodyCurrentMeasurements = undefined
			editor.makeBodyComparison = undefined
			editor.clearBodyTattoos = undefined
			editor.restoreBodyTattoos = undefined
			editor.bodyStudyControls = undefined
			editor.confirmBodyTattoo = undefined
			editor.cancelBodyTattoo = undefined
			editor.deleteBodyTattoo = undefined
			editor.toggleBodyTattooFitting = undefined
			editor.pickUpBodyTattoo = undefined
			editor.bodyLayers = undefined
			editor.previewScene.remove(scene)
			editor.controls.enabled = true
			editor.bodyStudyFrame = undefined
			editor.invalidateBodyStudy = undefined
			orbit.removeEventListener('change', invalidate)
			orbit.removeEventListener('start', editor.pauseAutomaticOrbit)
			orbit.removeEventListener('end', editor.pauseAutomaticOrbit)
			host.removeEventListener('pointerdown', start, true)
			host.removeEventListener('pointerup', place, true)
			host.removeEventListener('pointermove', move, true)
			host.removeEventListener('pointerleave', leave)
			host.removeEventListener('pointercancel', cancelPointer, true)
			marker.destroy()
			measurementLine.geometry.dispose()
			measurementPoints.geometry.dispose()
			measurementLine.material.dispose()
			measurementPoints.material.dispose()
			orbit.dispose()
			editor.bodyStudyCapture = undefined
			editor.bodyStudyPlacement = undefined
			stamp?.dispose()
			for (const model of models.values()) void model.then(({ group }) => disposeModel(group), () => {})
			models.clear()

		},
	}
}
