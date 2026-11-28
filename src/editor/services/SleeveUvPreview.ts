import { glassMarkerMaterial } from '@/editor/lib/widget/glassMarkerMaterial'
import { SLEEVE_MAP_BOUNDARY_HEIGHTS, SLEEVE_MAP_LANDMARKS, WRIST_Y } from '@/editor/main/ArmMeasurements'
import { CIRCULAR_WRAP_COLUMNS } from '@/editor/main/CircularWrap'
import { getCircularProjection } from '@/editor/services/CircularBake'
import type { Piece } from '@/editor/main/PlacedMeshList'
import type { Editor } from '@/editor/main/Editor'
import {
	BufferGeometry, Camera, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, Scene, PlaneGeometry,
	Raycaster, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget,
} from 'three'

const SIZE = 768
const TILE_GAP = 52
const SHOULDER_TILE_Y = SIZE + TILE_GAP
const SHOULDER_TILE_HEIGHT = 288
const HAND_TILE_Y = SHOULDER_TILE_Y + SHOULDER_TILE_HEIGHT + TILE_GAP
const TILE_OFFSETS = [0, SHOULDER_TILE_Y, HAND_TILE_Y]
export const SLEEVE_MAP_SIZE = { width: SIZE, height: HAND_TILE_Y + SIZE }
export type MapPoint = { x: number; y: number; zone?: number; faceIndex?: number }
export type MapJoin = { sides: [MapPoint, MapPoint]; ink: [boolean, boolean] }
type Point = MapPoint

type ZoneVertex = Point & { height: number }
type ZoneRegion = { path: Path2D; left: number; top: number; right: number; bottom: number }

// The main UV island is authored wrist-up. Rotate it without mirroring the artwork.
function tilePoint(u: number, v: number, materialIndex: number): Point {
	return materialIndex === 1 ? { x: (1 - u) * SIZE, y: v * SIZE } : { x: u * SIZE, y: (1 - v) * SIZE }
}

function clipZone(vertices: ZoneVertex[], height: number, above: boolean): ZoneVertex[] {
	const result: ZoneVertex[] = []
	for (const [i, a] of vertices.entries()) {
		const b = vertices[(i + 1) % vertices.length]
		const insideA = above ? a.height >= height : a.height <= height
		const insideB = above ? b.height >= height : b.height <= height
		if (insideA) result.push(a)
		if (insideA === insideB) continue
		const f = (height - a.height) / (b.height - a.height)
		result.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, height })
	}
	return result
}

const FINGER_ANCHORS: [string, number, number][] = [
	['Thumb', 0.73, 0.55], ['Thumb', 0.86, 0.53],
	['Ring finger', 0.87, 0.21], ['Ring finger', 0.19, 0.71],
	['Index finger', 0.61, 0.84], ['Index finger', 0.88, 0.87],
	['Little finger', 0.73, 0.89], ['Little finger', 0.06, 0.70],
	['Middle finger', 0.33, 0.75], ['Middle finger', 0.46, 0.68],
]

function buildFingerPaths(geometry: BufferGeometry, context: CanvasRenderingContext2D): Map<string, Path2D[]> {
	const positions = geometry.getAttribute('position')
	const vertices = new Map<string, number>()
	const parent: number[] = []
	const root = (triangle: number): number => {
		while (parent[triangle] !== triangle) {
			parent[triangle] = parent[parent[triangle]]
			triangle = parent[triangle]
		}
		return triangle
	}
	for (let i = 0; i < positions.count; i += 3) {
		const triangle = i / 3
		parent.push(triangle)
		for (let j = i; j < i + 3; j++) {
			const key = `${Math.round(positions.getX(j) * 1e6)},${Math.round(positions.getY(j) * 1e6)}`
			const previous = vertices.get(key)
			if (previous === undefined) vertices.set(key, triangle)
			else parent[root(triangle)] = root(previous)
		}
	}
	const components = new Map<number, Path2D>()
	for (let i = 0; i < positions.count; i += 3) {
		const id = root(i / 3)
		const path = components.get(id) ?? new Path2D()
		path.moveTo(positions.getX(i) * SIZE, (1 - positions.getY(i)) * SIZE + HAND_TILE_Y)
		for (let j = i + 1; j < i + 3; j++) path.lineTo(positions.getX(j) * SIZE, (1 - positions.getY(j)) * SIZE + HAND_TILE_Y)
		path.closePath()
		components.set(id, path)
	}
	const fingers = new Map<string, Path2D[]>()
	for (const [label, x, y] of FINGER_ANCHORS) {
		const path = [...components.values()].find((item) => context.isPointInPath(item, x * SIZE, HAND_TILE_Y + y * SIZE))
		if (!path) continue
		const group = fingers.get(label) ?? []
		if (!group.includes(path)) group.push(path)
		fingers.set(label, group)
	}
	return fingers
}

type Edge = { a: Point; b: Point; count: number }

export class SleeveUvPreview {
	private readonly target = new WebGLRenderTarget(SIZE, SIZE)
	private readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
	private readonly material = new ShaderMaterial({
		uniforms: {
			uBodyMap: { value: null },
			uMode: { value: 0 },
			uOpacity: { value: 1 },
			uContrast: { value: 1 },
			uHighlight: { value: false },
			uSkin: { value: null },
			uOnSkin: { value: false },
		},
		transparent: true,
		depthWrite: false,
		side: DoubleSide,
		depthTest: false,
		vertexShader: `
			varying vec2 vUv;
			void main() {
				vUv = position.xy;
				gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0);
			}
		`,
		fragmentShader: `
			uniform sampler2D uBodyMap;
			uniform int uMode;
			uniform float uOpacity;
			uniform float uContrast;
			uniform bool uHighlight;
			uniform sampler2D uSkin;
			uniform bool uOnSkin;
			varying vec2 vUv;
			void main() {
				vec4 pixel = texture2D(uBodyMap, vUv);
				if (uMode == 1) {
					gl_FragColor = vec4(vec3(0.95), 1.0);
					return;
				}
				vec3 linear = clamp(pixel.rgb, 0.0, 1.0);
				if (uMode == 2) {
					float paper = min(pixel.r, min(pixel.g, pixel.b));
					pixel.a *= uOpacity * (1.0 - smoothstep(0.85, 1.0, paper));
					linear = clamp((linear - 0.5) * uContrast + 0.5, 0.0, 1.0);
					if (uOnSkin) linear *= texture2D(uSkin, vUv).rgb;
					if (uHighlight) linear = mix(linear, vec3(0.04, 0.77, 0.86), 0.65);
				}
				vec3 srgb = mix(12.92 * linear, 1.055 * pow(linear, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, linear));
				gl_FragColor = vec4(srgb, pixel.a);
			}
		`,
	})
	private readonly scene = new Scene()
	private readonly camera = new Camera()
	private readonly pointMarker = new Mesh(new PlaneGeometry(0.028, 0.028),
		glassMarkerMaterial('#c084fc'))
	private readonly fingerHighlight = new Mesh(new BufferGeometry(), new MeshBasicMaterial({
		color: '#fbbf24', transparent: true, opacity: 0.28, depthWrite: false, toneMapped: false,
	}))
	private readonly hoverMarker = new Mesh(this.pointMarker.geometry,
		glassMarkerMaterial('#fbbf24'))
	private readonly readBuffer = new Uint8Array(SIZE * SIZE * 4)
	private readonly tiles: { geometry: BufferGeometry; outline: Path2D; materialIndex: number }[]
	private zoneBoundaries = new Path2D()
	private zoneMeasurements = this.editor.controller.getArmMeasurements()
	private zoneGeometry: BufferGeometry | null = null
	private zoneRegions: ZoneRegion[] = []
	private readonly targetContext = document.createElement('canvas').getContext('2d')!
	private readonly fingerPaths: Map<string, Path2D[]>
	private readonly zoneOrigins: MapPoint[] = []
	private readonly landmarks: { label: string; point: Point }[] = []

	public constructor(private readonly editor: Editor) {
		const source = editor.previewMesh.mesh.geometry
		const group = source.groups.find((entry) => entry.materialIndex === 1)
		const uv = source.getAttribute('uv')
		if (!group || !uv) throw new Error('Editable UV region is missing.')

		const bodyPositions = source.getAttribute('position')
		for (const { label, y } of SLEEVE_MAP_LANDMARKS) {
			const height = editor.controller.getSleeveLandmarkHeight(y)
			let nearest = Infinity
			let point: Point | undefined
			for (let i = group.start; i < group.start + group.count; i++) {
				const id = source.index?.getX(i) ?? i
				const distance = Math.abs(bodyPositions.getY(id) - height) + 0.35 * Math.abs(uv.getX(id) - 0.5)
				if (distance >= nearest) continue
				nearest = distance
				point = { x: uv.getX(id), y: uv.getY(id) }
			}
			if (point) this.landmarks.push({ label, point })
		}
		this.tiles = [this.buildTile(source, 1), this.buildTile(source, 0, true), this.buildTile(source, 0, false)]
		this.fingerPaths = buildFingerPaths(this.tiles[2].geometry, this.targetContext)
		this.mesh = new Mesh(this.tiles[0].geometry, this.material)
		this.mesh.frustumCulled = false
		this.scene.add(this.mesh)
		this.pointMarker.name = 'SleeveUvPoint'
		this.pointMarker.frustumCulled = false
		this.pointMarker.visible = false
		this.pointMarker.renderOrder = 101
		this.hoverMarker.name = 'SleeveUvHoverPoint'
		this.hoverMarker.frustumCulled = false
		this.hoverMarker.visible = false
		this.hoverMarker.renderOrder = 100
		this.fingerHighlight.name = 'SleeveUvFingerHighlight'
		this.fingerHighlight.visible = false
		this.fingerHighlight.renderOrder = 99
	}

	private buildTile(source: BufferGeometry, materialIndex: number, aboveWrist?: boolean) {
		const group = source.groups.find((entry) => entry.materialIndex === materialIndex)
		if (!group) throw new Error('UV tile is missing.')
		const uv = source.getAttribute('uv')

		const positions: number[] = []
		const edges = new Map<string, Edge>()
		const body = source.getAttribute('position')
		const wrist = this.editor.controller.getSleeveLandmarkHeight(WRIST_Y)
		const vertex = (index: number): ZoneVertex => {
			const id = source.index?.getX(index) ?? index
			return { x: uv.getX(id) - (materialIndex === 0 ? 1 : 0), y: uv.getY(id), height: body.getY(id) }
		}
		const key = ({ x, y }: Point) => `${Math.round(x * 1e6)},${Math.round(y * 1e6)}`
		const addEdge = (a: Point, b: Point) => {
			const ka = key(a), kb = key(b)
			if (ka === kb) return
			const id = ka < kb ? `${ka};${kb}` : `${kb};${ka}`
			const existing = edges.get(id)
			if (existing) existing.count++
			else edges.set(id, { a, b, count: 1 })
		}
		for (let i = group.start; i < group.start + group.count; i += 3) {
			const triangle = [vertex(i), vertex(i + 1), vertex(i + 2)]
			const polygon = aboveWrist === undefined ? triangle : clipZone(triangle, wrist, aboveWrist)
			if (polygon.length < 3) continue
			for (const [corner, point] of polygon.entries()) addEdge(point, polygon[(corner + 1) % polygon.length])
			for (let corner = 1; corner < polygon.length - 1; corner++) {
				for (const { x, y } of [polygon[0], polygon[corner], polygon[corner + 1]]) positions.push(x, y, 0)
			}
		}
		const outline = new Path2D()
		for (const { a, b, count } of edges.values()) {
			if (count !== 1) continue
			const start = tilePoint(a.x, a.y, materialIndex)
			const end = tilePoint(b.x, b.y, materialIndex)
			outline.moveTo(start.x, start.y)
			outline.lineTo(end.x, end.y)
		}
		const geometry = new BufferGeometry()
		geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
		return { geometry, outline, materialIndex }
	}

	public draw(canvas: HTMLCanvasElement, showSeams: boolean, t: (label: string) => string, showSelectedSeam = true, showZoneLabels = true, showZoneBoundaries = true, sketchesOnly = false, showHandLabels = false, isolate = false, transparentInk = false): void {
		const ctx = canvas.getContext('2d')
		const materials = this.editor.previewMesh.mesh.material
		if (!ctx || !Array.isArray(materials)) throw new Error('UV preview is unavailable.')
		if (canvas.width !== SLEEVE_MAP_SIZE.width) canvas.width = SLEEVE_MAP_SIZE.width
		if (canvas.height !== SLEEVE_MAP_SIZE.height) canvas.height = SLEEVE_MAP_SIZE.height

		const renderer = this.editor.renderer
		const previousTarget = renderer.getRenderTarget()
		const previousColor = renderer.getClearColor(new Color())
		const previousAlpha = renderer.getClearAlpha()
		const previousAutoClear = renderer.autoClear
		const pixels = ctx.createImageData(SIZE, SIZE)
		const rowSize = SIZE * 4
		try {
			renderer.setRenderTarget(this.target)
			renderer.setClearColor(0, 0)
			renderer.autoClear = true
			for (const [index, tile] of this.tiles.entries()) {
				const material = materials[tile.materialIndex]
				if (!(material instanceof MeshPhysicalMaterial) || !material.map) throw new Error('UV tile texture is unavailable.')
				this.mesh.geometry = tile.geometry
				const uniforms = this.material.uniforms
				const skin = tile.materialIndex === 0 ? this.editor.previewMesh.originalHandTexture : this.editor.previewMesh.originalEditableTexture
				const selected = this.editor.controller.getSelectedPlacedMeshId()
				uniforms.uBodyMap.value = isolate && !sketchesOnly ? skin ?? material.map : material.map
				uniforms.uSkin.value = skin ?? material.map
				uniforms.uOnSkin.value = !sketchesOnly && !transparentInk
				uniforms.uMode.value = sketchesOnly ? 1 : 0
				renderer.autoClear = true
				if (transparentInk) renderer.clear(true, true, true)
				else renderer.render(this.scene, this.camera)
				if (sketchesOnly || isolate) {
					renderer.autoClear = false
					for (const piece of this.editor.controller.project.placedMeshList.getAll()) {
						const texture = piece.bakedTarget?.get(tile.materialIndex)?.texture
						if ((isolate && piece.id !== selected) || !piece.visible || piece.kind !== 'drapedPatch' || !texture || !piece.opacity) continue
						uniforms.uBodyMap.value = texture
						uniforms.uMode.value = 2
						uniforms.uOpacity.value = piece.opacity
						uniforms.uContrast.value = piece.contrast
						uniforms.uHighlight.value = !transparentInk && piece.id === selected
						renderer.render(this.scene, this.camera)
					}
				}
				renderer.readRenderTargetPixels(this.target, 0, 0, SIZE, SIZE, this.readBuffer)
				if (transparentInk) {
					for (let i = 0; i < this.readBuffer.length; i += 4) {
						const alpha = this.readBuffer[i + 3]
						if (!alpha || alpha === 255) continue
						for (let channel = 0; channel < 3; channel++) {
							this.readBuffer[i + channel] = Math.min(255, Math.round(this.readBuffer[i + channel] * 255 / alpha))
						}
					}
				}
				for (let row = 0; row < SIZE; row++) {
					const offset = (SIZE - 1 - row) * rowSize
					if (tile.materialIndex === 1) {
						for (let column = 0; column < SIZE; column++) {
							const from = row * rowSize + (SIZE - 1 - column) * 4
							const to = row * rowSize + column * 4
							pixels.data[to] = this.readBuffer[from]
							pixels.data[to + 1] = this.readBuffer[from + 1]
							pixels.data[to + 2] = this.readBuffer[from + 2]
							pixels.data[to + 3] = this.readBuffer[from + 3]
						}
					} else {
						pixels.data.set(this.readBuffer.subarray(offset, offset + rowSize), row * rowSize)
					}
				}
				ctx.putImageData(pixels, 0, TILE_OFFSETS[index], 0, 0, SIZE, index === 1 ? SHOULDER_TILE_HEIGHT : SIZE)
			}
		} finally {
			renderer.setRenderTarget(previousTarget)
			renderer.setClearColor(previousColor, previousAlpha)
			renderer.autoClear = previousAutoClear
		}

		this.updateZoneBoundaries()
		ctx.save()
		if (showZoneBoundaries) {
			ctx.lineCap = 'round'
			ctx.strokeStyle = 'rgba(20, 20, 20, 0.72)'
			ctx.lineWidth = 4
			ctx.stroke(this.zoneBoundaries)
			ctx.strokeStyle = 'rgba(255, 247, 234, 0.9)'
			ctx.lineWidth = 2
			ctx.stroke(this.zoneBoundaries)
		}
		ctx.font = '600 17px system-ui'
		ctx.textAlign = 'center'
		ctx.textBaseline = 'middle'
		for (const { label, point } of showZoneLabels ? this.landmarks : []) {
			const { x, y } = tilePoint(point.x, point.y, 1)
			this.drawLabel(ctx, t(label), x, y)
		}
		if (showZoneLabels) {
			this.drawLabel(ctx, t('Shoulder UV piece'), SIZE / 2, SHOULDER_TILE_Y - TILE_GAP / 2)
			this.drawLabel(ctx, t('Hand and fingers'), SIZE / 2, HAND_TILE_Y - TILE_GAP / 2)
		}
		if (showHandLabels) {
			const handTop = HAND_TILE_Y
			const labels = [
				{ label: 'Back of hand', x: 0.41, y: 0.90, top: 0 },
				{ label: 'Palm', x: 0.23, y: 0.33, top: handTop },
				{ label: 'UV 1', x: 0.03, y: 0.038, top: handTop },
				{ label: 'UV 2', x: 0.03, y: 0.10, top: handTop },
				{ label: 'Thin UV strips', x: 0.15, y: 0.030, top: handTop },
				...FINGER_ANCHORS.map(([label, x, y]) => ({ label, x, y, top: handTop })),
			]
			for (const { label, x, y, top } of labels) {
				this.drawLabel(ctx, t(label), x * SIZE, top + y * SIZE)
			}
		}
		ctx.restore()
		if (showSeams) {
			for (const [index, tile] of this.tiles.entries()) {
				ctx.save()
				ctx.translate(0, TILE_OFFSETS[index])
				ctx.beginPath()
				ctx.rect(0, 0, SIZE, index === 1 ? SHOULDER_TILE_HEIGHT : SIZE)
				ctx.clip()
				ctx.strokeStyle = '#082f37'
				ctx.lineWidth = 3
				ctx.stroke(tile.outline)
				ctx.strokeStyle = '#67e8f9'
				ctx.lineWidth = 1.5
				ctx.setLineDash([4, 3])
				ctx.stroke(tile.outline)
				if (showSelectedSeam) this.drawSelectedSeam(ctx, tile.materialIndex, index)
				ctx.restore()
			}
		}
	}

	private drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
		const width = ctx.measureText(text).width
		x = Math.min(SIZE - width / 2 - 5, Math.max(width / 2 + 5, x))
		ctx.beginPath()
		ctx.roundRect(x - width / 2 - 5, y - 11, width + 10, 22, 11)
		ctx.fillStyle = 'rgba(18, 18, 18, 0.58)'
		ctx.fill()
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)'
		ctx.lineWidth = 1
		ctx.stroke()
		ctx.fillStyle = '#fafafa'
		ctx.fillText(text, x, y)
	}

	public fingerAt(point: MapPoint): string | null {
		if (!this.isHandPoint(point)) return null
		for (const [finger, paths] of this.fingerPaths) {
			if (paths.some((path) => this.targetContext.isPointInPath(path, point.x, point.y))) return finger
		}
		return null
	}

	public highlightFinger(canvas: HTMLCanvasElement, finger: string): void {
		const ctx = canvas.getContext('2d')
		const paths = this.fingerPaths.get(finger)
		if (!ctx || !paths) return
		ctx.save()
		ctx.fillStyle = 'rgba(251, 191, 36, 0.23)'
		for (const path of paths) ctx.fill(path)
		ctx.restore()
	}

	public highlightModelFinger(finger: string | null): void {
		const paths = finger ? this.fingerPaths.get(finger) : undefined
		this.fingerHighlight.visible = false
		if (!paths) return
		const body = this.editor.previewMesh.mesh
		const geometry = body.geometry
		const group = geometry.groups.find((entry) => entry.materialIndex === 0)
		if (!group) return
		const uv = geometry.getAttribute('uv')
		const positions = geometry.getAttribute('position')
		const normals = geometry.getAttribute('normal')
		const wrist = this.editor.controller.getSleeveLandmarkHeight(WRIST_Y)
		const position = new Vector3()
		const normal = new Vector3()
		const vertices: number[] = []
		body.updateWorldMatrix(true, false)
		for (let i = group.start; i < group.start + group.count; i += 3) {
			const ids = [0, 1, 2].map((corner) => geometry.index?.getX(i + corner) ?? i + corner)
			if (ids.some((index) => positions.getY(index) > wrist)) continue
			const u = ids.reduce((sum, index) => sum + uv.getX(index) - 1, 0) / 3
			const v = ids.reduce((sum, index) => sum + uv.getY(index), 0) / 3
			if (!paths.some((path) => this.targetContext.isPointInPath(path, u * SIZE, HAND_TILE_Y + (1 - v) * SIZE))) continue
			for (const index of ids) {
				position.fromBufferAttribute(positions, index).applyMatrix4(body.matrixWorld)
				normal.fromBufferAttribute(normals, index).transformDirection(body.matrixWorld)
				position.addScaledVector(normal, 0.0025)
				vertices.push(position.x, position.y, position.z)
			}
		}
		this.fingerHighlight.geometry.dispose()
		this.fingerHighlight.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(vertices, 3))
		if (!this.fingerHighlight.parent) this.editor.overlayScene.add(this.fingerHighlight)
		this.fingerHighlight.visible = vertices.length > 0
	}

	public drawZones(source: HTMLCanvasElement, targets: HTMLCanvasElement[]): void {
		const handY = HAND_TILE_Y
		for (const [index, target] of targets.entries()) {
			const region = this.zoneRegions[index]
			const isHand = index === 3
			const isShoulderPiece = index === 4
			const isTile = isHand || isShoulderPiece
			if (!isTile && (!region || !Number.isFinite(region.left))) continue
			const left = isTile ? 0 : Math.max(0, Math.floor(region.left) - 3)
			const top = isHand ? handY : isShoulderPiece ? SHOULDER_TILE_Y : Math.max(0, Math.floor(region.top) - 3)
			const right = isTile ? SIZE : Math.min(SIZE, Math.ceil(region.right) + 3)
			const bottom = isHand ? handY + SIZE : isShoulderPiece ? SHOULDER_TILE_Y + SHOULDER_TILE_HEIGHT : Math.min(SIZE, Math.ceil(region.bottom) + 3)
			this.zoneOrigins[index] = { x: left, y: top }
			target.width = right - left
			target.height = bottom - top
			const ctx = target.getContext('2d')
			if (!ctx) continue
			ctx.translate(-left, -top)
			if (!isTile) ctx.clip(region.path)
			ctx.drawImage(source, 0, 0)
		}
	}

	public pickModelPoint(clientX: number, clientY: number): MapPoint | null {
		const bounds = this.editor.getDomElement().getBoundingClientRect()
		this.editor.updateCameraMatrix()
		const ray = new Raycaster()
		ray.setFromCamera(new Vector2(
			(clientX - bounds.left) / bounds.width * 2 - 1,
			1 - (clientY - bounds.top) / bounds.height * 2
		), this.editor.camera)
		const body = this.editor.previewMesh.mesh
		body.updateWorldMatrix(true, false)
		const hit = ray.intersectObject(body, false)[0]
		if (!hit?.uv || !hit.face) return null
		const secondaryTile = hit.face.materialIndex === 0
		const height = body.worldToLocal(hit.point.clone()).y
		const wrist = this.editor.controller.getSleeveLandmarkHeight(WRIST_Y)
		const elbow = this.editor.controller.getSleeveLandmarkHeight(SLEEVE_MAP_BOUNDARY_HEIGHTS[0])
		const point = tilePoint(hit.uv.x - (secondaryTile ? 1 : 0), hit.uv.y, secondaryTile ? 0 : 1)
		return {
			x: point.x,
			y: point.y + (secondaryTile ? height < wrist ? HAND_TILE_Y : SHOULDER_TILE_Y : 0),
			zone: secondaryTile ? height < wrist ? 3 : 4 : height >= elbow ? 0 : height >= wrist ? 1 : 2,
			faceIndex: hit.faceIndex ?? undefined,
		}
	}

	/** Pair edges that share the same 3D segment but are cut apart in the texture atlas. */
	public findInkJoins(): MapJoin[] {
		const piece = this.editor.controller.getSelectedPlacedMesh()
		if (!piece?.visible || !piece.opacity || !piece.bakedTarget) return []
		const body = this.editor.previewMesh.mesh.geometry
		const uv = body.getAttribute('uv')
		const positions = body.getAttribute('position')
		type Side = { a: number; b: number; inside: number; material: number; face: number }
		const edges = new Map<string, Side>()
		const pairs: [Side, Side][] = []
		const key = (id: number) => [positions.getX(id), positions.getY(id), positions.getZ(id)]
			.map((value) => Math.round(value * 1e5)).join(',')
		for (const group of body.groups) {
			for (let i = group.start; i < group.start + group.count; i += 3) {
				const ids = [0, 1, 2].map((corner) => body.index?.getX(i + corner) ?? i + corner)
				for (let side = 0; side < 3; side++) {
					let a = ids[side], b = ids[(side + 1) % 3]
					const ka = key(a), kb = key(b)
					if (ka === kb) continue
					if (ka > kb) [a, b] = [b, a]
					const id = ka < kb ? `${ka}:${kb}` : `${kb}:${ka}`
					const edge = { a, b, inside: ids[(side + 2) % 3], material: group.materialIndex ?? 1, face: i / 3 }
					const previous = edges.get(id)
					if (!previous) {
						edges.set(id, edge)
						continue
					}
					if (Math.abs(uv.getX(a) - uv.getX(previous.a)) + Math.abs(uv.getY(a) - uv.getY(previous.a)) +
						Math.abs(uv.getX(b) - uv.getX(previous.b)) + Math.abs(uv.getY(b) - uv.getY(previous.b)) > 1e-4) {
						pairs.push([previous, edge])
					}
				}
			}
		}
		const renderer = this.editor.renderer
		const buffers = new Map<number, Uint8Array>()
		for (const [index, target] of piece.bakedTarget) {
			const data = new Uint8Array(target.width * target.height * 4)
			renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, data)
			buffers.set(index, data)
		}
		const controller = this.editor.controller
		const wrist = controller.getSleeveLandmarkHeight(WRIST_Y)
		const elbow = controller.getSleeveLandmarkHeight(SLEEVE_MAP_BOUNDARY_HEIGHTS[0])
		const sample = ({ a, b, inside, material, face }: Side, f: number): { point: MapPoint; ink: boolean } | null => {
			const target = piece.bakedTarget!.get(material)
			const x = (uv.getX(a) * (1 - f) + uv.getX(b) * f) * 0.84 + uv.getX(inside) * 0.16 - (material === 0 ? 1 : 0)
			const y = (uv.getY(a) * (1 - f) + uv.getY(b) * f) * 0.84 + uv.getY(inside) * 0.16
			if (x <= 0 || x >= 1 || y <= 0 || y >= 1) return null
			const pixels = buffers.get(material)
			let ink = false
			if (target && pixels) {
				const offset = (Math.floor(y * target.height) * target.width + Math.floor(x * target.width)) * 4
				ink = pixels[offset + 3] >= 32 && Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]) <= 220
			}
			const height = positions.getY(a) * (1 - f) + positions.getY(b) * f
			const zone = material === 0 ? height < wrist ? 3 : 4 : height >= elbow ? 0 : height >= wrist ? 1 : 2
			const point = tilePoint(x, y, material)
			point.y += zone === 3 ? HAND_TILE_Y : zone === 4 ? SHOULDER_TILE_Y : 0
			point.zone = zone
			point.faceIndex = face
			return { point, ink }
		}
		const joins: MapJoin[] = []
		for (const [one, two] of pairs) {
			for (const f of [0.5, 0.2, 0.8]) {
				const a = sample(one, f)
				const b = sample(two, f)
				if (!a || !b || (!a.ink && !b.ink)) continue
				const oneSided = a.ink !== b.ink
				if (!joins.some(({ sides: [point], ink }) => (ink[0] !== ink[1]) === oneSided &&
					Math.hypot(a.point.x - point.x, a.point.y - point.y) < 13)) {
					joins.push({ sides: [a.point, b.point], ink: [a.ink, b.ink] })
				}
				break
			}
		}
		return joins
	}

	public drawJoins(canvas: HTMLCanvasElement, joins: MapJoin[], active: MapJoin | null): void {
		const ctx = canvas.getContext('2d')
		if (!ctx) return
		ctx.save()
		ctx.lineWidth = 2
		for (const join of joins) {
			const oneSided = join.ink[0] !== join.ink[1]
			const color = oneSided ? '#f472b6' : '#fb923c'
			const radius = join === active ? 8 : 5
			for (const [index, point] of join.sides.entries()) {
				ctx.beginPath()
				ctx.arc(point.x, point.y, radius, 0, Math.PI * 2)
				ctx.strokeStyle = '#24171e'
				ctx.stroke()
				if (join.ink[index]) {
					ctx.fillStyle = color
					ctx.fill()
				} else {
					ctx.strokeStyle = color
					ctx.stroke()
				}
				if (join === active) {
					ctx.strokeStyle = '#fff7ed'
					ctx.beginPath()
					ctx.arc(point.x, point.y, radius + 3, 0, Math.PI * 2)
					ctx.stroke()
				}
			}
		}
		ctx.restore()
	}

	public mapSurface(point: MapPoint): { position: Vector3; normal: Vector3 } | null {
		this.drawPoint(null, point, true)
		if (!this.hoverMarker.visible) return null
		return { position: this.hoverMarker.position.clone().addScaledVector(this.hoverMarker.up, -0.012), normal: this.hoverMarker.up.clone() }
	}

	public coveredZones(piece: Piece | null | undefined): number[] {
		if (!piece?.visible || !piece.opacity || piece.kind !== 'drapedPatch' || !piece.bakedTarget?.size) return []
		const position = piece.mesh.geometry.getAttribute('position')
		const point = new Vector3()
		const body = this.editor.previewMesh.mesh
		const elbow = this.editor.controller.getSleeveLandmarkHeight(SLEEVE_MAP_BOUNDARY_HEIGHTS[0])
		const wrist = this.editor.controller.getSleeveLandmarkHeight(SLEEVE_MAP_BOUNDARY_HEIGHTS[1])
		let low = Infinity, high = -Infinity
		piece.mesh.updateWorldMatrix(true, false)
		for (let index = 0; index < position.count; index++) {
			body.worldToLocal(point.fromBufferAttribute(position, index).applyMatrix4(piece.mesh.matrixWorld))
			low = Math.min(low, point.y)
			high = Math.max(high, point.y)
		}
		const main = piece.bakedTarget.has(1), secondary = piece.bakedTarget.has(0)
		return [
			main && high >= elbow,
			main && low <= elbow && high >= wrist,
			main && low <= wrist,
			secondary && low <= wrist,
			secondary && high >= wrist,
		].flatMap((covered, index) => covered ? [index] : [])
	}

	public layerAt(point: MapPoint): string | undefined {
		const secondary = point.y >= SHOULDER_TILE_Y
		const top = point.y >= HAND_TILE_Y ? HAND_TILE_Y : SHOULDER_TILE_Y
		if (point.x < 0 || point.x >= SIZE || point.y < 0 || (!secondary && point.y >= SIZE) ||
			(secondary && point.y < HAND_TILE_Y && point.y >= SHOULDER_TILE_Y + SHOULDER_TILE_HEIGHT)) return
		const u = secondary ? point.x / SIZE : 1 - point.x / SIZE
		const v = secondary ? 1 - (point.y - top) / SIZE : point.y / SIZE
		const sample = new Uint8Array(4)
		const pieces = this.editor.controller.project.placedMeshList.getAll()
		for (const piece of [...pieces].reverse()) {
			const target = piece.bakedTarget?.get(secondary ? 0 : 1)
			if (piece.kind !== 'drapedPatch' || !piece.visible || !piece.opacity || !target) continue
			const x = Math.min(target.width - 1, Math.floor(u * target.width))
			const y = Math.min(target.height - 1, Math.floor(v * target.height))
			this.editor.renderer.readRenderTargetPixels(target, x, y, 1, 1, sample)
			if (sample[3] * piece.opacity > 16 && Math.min(sample[0], sample[1], sample[2]) < 248) return piece.id
		}
	}

	public focusPoint(point: MapPoint): boolean {
		this.drawPoint(null, point)
		if (!this.pointMarker.visible) return false
		const { camera, controls } = this.editor
		const distance = Math.max(controls.minDistance, 1.1)
		controls.target.copy(this.pointMarker.position)
		camera.position.copy(controls.target).addScaledVector(this.pointMarker.up, distance)
		controls.update()
		return true
	}

	public getZoneCanvasPoint(point: MapPoint): MapPoint {
		const origin = point.zone === undefined ? undefined : this.zoneOrigins[point.zone]
		return origin ? { x: point.x - origin.x, y: point.y - origin.y } : point
	}

	public isHandPoint(point: MapPoint): boolean {
		return point.y >= HAND_TILE_Y
	}

	public getMapPoint(x: number, y: number, zone?: number): MapPoint | null {
		if (zone === undefined) return { x, y }
		const origin = this.zoneOrigins[zone]
		if (!origin) return null
		const point = { x: x + origin.x, y: y + origin.y, zone }
		if (zone < 3 && !this.targetContext.isPointInPath(this.zoneRegions[zone].path, point.x, point.y)) return null
		return point
	}

	public drawPoint(canvas: HTMLCanvasElement | null, point: MapPoint | null, hover = false): void {
		const marker = hover ? this.hoverMarker : this.pointMarker
		marker.visible = false
		if (!point) return
		const body = this.editor.previewMesh.mesh
		const geometry = body.geometry
		const inHand = this.isHandPoint(point)
		const inShoulderPiece = point.y >= SHOULDER_TILE_Y && point.y < SHOULDER_TILE_Y + SHOULDER_TILE_HEIGHT
		const secondaryTile = inHand || inShoulderPiece
		if (!secondaryTile && point.y >= SIZE) return
		const controller = this.editor.controller
		const wrist = controller.getSleeveLandmarkHeight(WRIST_Y)
		const elbow = point.zone === undefined ? Infinity :
			controller.getSleeveLandmarkHeight(SLEEVE_MAP_BOUNDARY_HEIGHTS[0])
		const lower = inShoulderPiece ? wrist : point.zone === 0 ? elbow : point.zone === 1 ? wrist : -Infinity
		const upper = inHand || point.zone === 2 ? wrist : point.zone === 1 ? elbow : Infinity
		const group = geometry.groups.find((entry) => entry.materialIndex === (secondaryTile ? 0 : 1))
		if (!group) return
		const u = secondaryTile ? 1 + point.x / SIZE : 1 - point.x / SIZE
		const v = secondaryTile ? 1 - (point.y - (inHand ? HAND_TILE_Y : SHOULDER_TILE_Y)) / SIZE : point.y / SIZE
		const uv = geometry.getAttribute('uv')
		const positions = geometry.getAttribute('position')
		const normals = geometry.getAttribute('normal')
		const sample = new Vector3()
		const start = point.faceIndex === undefined ? group.start : point.faceIndex * 3
		const end = point.faceIndex === undefined ? group.start + group.count : start + 3
		for (let i = start; i < end; i += 3) {
			const a = geometry.index?.getX(i) ?? i
			const b = geometry.index?.getX(i + 1) ?? i + 1
			const c = geometry.index?.getX(i + 2) ?? i + 2
			const ax = uv.getX(a), ay = uv.getY(a)
			const bx = uv.getX(b) - ax, by = uv.getY(b) - ay
			const cx = uv.getX(c) - ax, cy = uv.getY(c) - ay
			const determinant = bx * cy - by * cx
			if (Math.abs(determinant) < 1e-12) continue
			const wb = ((u - ax) * cy - (v - ay) * cx) / determinant
			const wc = (bx * (v - ay) - by * (u - ax)) / determinant
			const wa = 1 - wb - wc
			if (Math.min(wa, wb, wc) < -1e-6) continue
			// The second atlas also contains surface near the shoulder.
			const height = wa * positions.getY(a) + wb * positions.getY(b) + wc * positions.getY(c)
			if (point.faceIndex === undefined && (height < lower || height > upper)) continue
			body.updateWorldMatrix(true, false)
			marker.position.fromBufferAttribute(positions, a).multiplyScalar(wa)
				.addScaledVector(sample.fromBufferAttribute(positions, b), wb)
				.addScaledVector(sample.fromBufferAttribute(positions, c), wc)
				.applyMatrix4(body.matrixWorld)
			marker.up.fromBufferAttribute(normals, a).multiplyScalar(wa)
				.addScaledVector(sample.fromBufferAttribute(normals, b), wb)
				.addScaledVector(sample.fromBufferAttribute(normals, c), wc)
				.transformDirection(body.matrixWorld)
			marker.position.addScaledVector(marker.up, 0.012)
			if (!marker.parent) this.editor.overlayScene.add(marker)
			marker.visible = true
			const ctx = canvas?.getContext('2d')
			if (ctx) {
				ctx.save()
				ctx.beginPath()
				ctx.arc(point.x, point.y, 8, 0, Math.PI * 2)
				const tint = ctx.createRadialGradient(point.x - 2, point.y - 2, 0, point.x, point.y, 8)
				tint.addColorStop(0, 'rgba(237, 217, 255, 0.88)')
				tint.addColorStop(1, 'rgba(164, 91, 229, 0.68)')
				ctx.fillStyle = tint
				ctx.fill()
				ctx.strokeStyle = 'rgba(224, 191, 255, 0.8)'
				ctx.lineWidth = 1
				ctx.stroke()
				ctx.restore()
			}
			return
		}
	}

	/** Intersect the editable body triangles in model space and interpolate their UVs. */
	private updateZoneBoundaries(): void {
		const source = this.editor.previewMesh.mesh.geometry
		const measurements = this.editor.controller.getArmMeasurements()
		if (this.zoneGeometry === source && this.zoneMeasurements === measurements) return
		this.zoneGeometry = source
		this.zoneMeasurements = measurements
		const path = new Path2D()
		const group = source.groups.find((entry) => entry.materialIndex === 1)
		if (!group) return
		const positions = source.getAttribute('position')
		const uv = source.getAttribute('uv')
		for (const reference of SLEEVE_MAP_BOUNDARY_HEIGHTS) {
			const height = this.editor.controller.getSleeveLandmarkHeight(reference)
			for (let i = group.start; i < group.start + group.count; i += 3) {
				let hits = 0
				for (let edge = 0; edge < 3; edge++) {
					const aSlot = i + edge
					const bSlot = i + (edge + 1) % 3
					const a = source.index?.getX(aSlot) ?? aSlot
					const b = source.index?.getX(bSlot) ?? bSlot
					const ay = positions.getY(a), by = positions.getY(b)
					if ((ay > height) === (by > height)) continue
					const fraction = (height - ay) / (by - ay)
					const u = uv.getX(a) + (uv.getX(b) - uv.getX(a)) * fraction
					const v = uv.getY(a) + (uv.getY(b) - uv.getY(a)) * fraction
					const point = tilePoint(u, v, 1)
					if (hits++ === 0) path.moveTo(point.x, point.y)
					else path.lineTo(point.x, point.y)
				}
			}
		}
		const [elbow, wrist] = SLEEVE_MAP_BOUNDARY_HEIGHTS.map((height) =>
			this.editor.controller.getSleeveLandmarkHeight(height))
		const ranges = [[elbow, Infinity], [wrist, elbow], [-Infinity, wrist]]
		this.zoneRegions = ranges.map(([min, max]) => {
			const region: ZoneRegion = { path: new Path2D(), left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
			for (let i = group.start; i < group.start + group.count; i += 3) {
				const triangle = [0, 1, 2].map((corner) => {
					const id = source.index?.getX(i + corner) ?? i + corner
					return { ...tilePoint(uv.getX(id), uv.getY(id), 1), height: positions.getY(id) }
				})
				const polygon = clipZone(clipZone(triangle, min, true), max, false)
				if (polygon.length < 3) continue
				polygon.forEach(({ x, y }, corner) => {
					if (corner === 0) region.path.moveTo(x, y)
					else region.path.lineTo(x, y)
					region.left = Math.min(region.left, x)
					region.top = Math.min(region.top, y)
					region.right = Math.max(region.right, x)
					region.bottom = Math.max(region.bottom, y)
				})
				region.path.closePath()
			}
			return region
		})
		this.zoneBoundaries = path
	}

	private drawSelectedSeam(ctx: CanvasRenderingContext2D, materialIndex: number, tileIndex: number): void {
		const piece = this.editor.controller.getSelectedPlacedMesh()
		if (!piece?.circular || !piece.visible) return
		const projection = getCircularProjection(piece.mesh)
		if (!projection) return
		const body = this.editor.previewMesh.mesh
		body.updateWorldMatrix(true, false)
		const positions = piece.mesh.geometry.getAttribute('position')
		const ray = new Raycaster()
		const point = new Vector3()
		const direction = new Vector3(projection.axis.x, 0, projection.axis.y)
		ctx.beginPath()
		let previous: Point | undefined
		for (let row = 0; row < projection.centers.length; row++) {
			point.fromBufferAttribute(positions, row * (CIRCULAR_WRAP_COLUMNS + 1)).applyMatrix4(piece.mesh.matrixWorld)
			ray.set(point.clone().addScaledVector(direction, 0.015), direction.clone().negate())
			ray.far = 0.035
			const hit = ray.intersectObject(body, false).find((entry) => entry.face?.materialIndex === materialIndex)
			if (!hit?.uv || (materialIndex === 0 && (body.worldToLocal(hit.point.clone()).y < this.editor.controller.getSleeveLandmarkHeight(WRIST_Y)) !== (tileIndex === 2))) {
				previous = undefined
				continue
			}
			const uv = hit.uv
			const { x, y } = tilePoint(uv.x - (materialIndex === 0 ? 1 : 0), uv.y, materialIndex)
			if (previous && Math.hypot(uv.x - previous.x, uv.y - previous.y) < 0.1) ctx.lineTo(x, y)
			else ctx.moveTo(x, y)
			previous = uv
		}
		ctx.setLineDash([])
		ctx.lineWidth = 4
		ctx.strokeStyle = '#45250e'
		ctx.stroke()
		ctx.lineWidth = 2
		ctx.strokeStyle = '#ffc37a'
		ctx.stroke()
	}

	public dispose(): void {
		this.fingerHighlight.removeFromParent()
		this.fingerHighlight.geometry.dispose()
		this.fingerHighlight.material.dispose()
		this.hoverMarker.removeFromParent()
		this.hoverMarker.material.dispose()
		this.pointMarker.removeFromParent()
		this.pointMarker.geometry.dispose()
		this.pointMarker.material.dispose()
		this.target.dispose()
		this.tiles.forEach(({ geometry }) => geometry.dispose())
		this.material.dispose()
	}
}
