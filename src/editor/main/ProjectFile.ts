import { DEFAULT_PROJECT_MODEL, type CameraView, type ProjectModel } from '@/editor/main/Project'
import { BASE_URL } from '@/editor/constants'
import type { ReactBridge } from '@/editor/main/ReactBridge'
import { validArmMeasurements } from '@/editor/main/ArmMeasurements'
import type { ArmMeasurements } from '@/editor/main/ArmMeasurements'
import type { MeshSnapshot } from '@/editor/main/MeshSnapshot'
import { Piece } from '@/editor/main/PlacedMeshList'
import { RegionMeshFactory } from '@/editor/main/RegionMeshFactory'
import type { RegionShape } from '@/editor/polygon/RegionShape'
import { validBodyMeasurementSettings, type BodyMeasurementSettings } from '@/editor/services/BodyMeasurements'
import type { BodyTattooSnapshots } from '@/editor/services/BodyTattooSnapshot'
import { BufferGeometry, Float32BufferAttribute, Quaternion, TextureLoader, Vector3 } from 'three'

export const MAX_PROJECT_FILE_SIZE = 128 * 1024 * 1024
const BUILT_INS = ['cat.webp', 'moon.webp', 'spider.webp']
const BUILT_IN_PREFIX = `${BASE_URL.replace(/\/$/, '')}/assets/images/tattoo/`
const IMAGE_DATA = /^data:image\/(?:png|jpeg|webp|gif|avif|bmp|x-icon);base64,[A-Za-z0-9+/]+=*$/i

export interface ProjectImage {
	id: string
	imageUrl: string
	cutoutUrl?: string
	cutoutSourceUrl?: string
}

export const DEFAULT_PROJECT_IMAGES = BUILT_INS.map((id) => ({ id, imageUrl: BUILT_IN_PREFIX + id }))

interface SavedMesh {
	vertices: number[]
	uv: number[]
	indices: number[]
	position: number[]
	rotation: number[]
	scale: number[]
}

interface SavedPiece {
	image: string
	shape: RegionShape
	contrast: number
	opacity?: number
	visible?: boolean
	name?: string
	mesh: SavedMesh
	circular?: true
	flat: SavedMesh | null
}

export interface ProjectFile {
	format: 'tattoo-sleeve-studio'
	version: 1
	model?: ProjectModel
	cameraView?: CameraView
	armMeasurements?: ArmMeasurements
	armGeometryVersion?: 2
	bodyMeasurements?: BodyMeasurementSettings
	bodyTattoos?: BodyTattooSnapshots
	images: { id: string; image: string; regions: RegionShape[]; cutout?: string; cutoutSource?: string }[]
	pieces: SavedPiece[]
}

function imageSource(url: string): string {
	if (url.startsWith('data:')) return url
	const absolute = new URL(url, location.href).href
	return DEFAULT_PROJECT_IMAGES.find((image) => new URL(image.imageUrl, location.href).href === absolute)?.id ?? url
}

export function imageUrl(source: string): string {
	return BUILT_INS.includes(source) ? BUILT_IN_PREFIX + source : source
}

function saveMesh({ geometry, position, quaternion, scale }: MeshSnapshot): SavedMesh {
	return {
		vertices: Array.from(geometry.attributes.position.array),
		uv: Array.from(geometry.attributes.uv.array),
		indices: geometry.index ? Array.from(geometry.index.array) : [],
		position: position.toArray(),
		rotation: quaternion.toArray(),
		scale: scale.toArray(),
	}
}

export function loadMesh(mesh: SavedMesh): MeshSnapshot {
	const geometry = new BufferGeometry()
	geometry.setAttribute('position', new Float32BufferAttribute(mesh.vertices, 3))
	geometry.setAttribute('uv', new Float32BufferAttribute(mesh.uv, 2))
	if (mesh.indices.length) geometry.setIndex(mesh.indices)
	geometry.computeVertexNormals()
	return {
		geometry,
		position: new Vector3().fromArray(mesh.position),
		quaternion: new Quaternion().fromArray(mesh.rotation),
		scale: new Vector3().fromArray(mesh.scale),
	}
}

export function captureProject(bridge: ReactBridge, images: ProjectImage[]): ProjectFile {
	const { controller } = bridge.editor
	const armMeasurements = controller.getArmMeasurements()
	const cameraView = controller.project.storedCameraView
	const bodyMeasurements = controller.project.getBodyMeasurements()
	return {
		format: 'tattoo-sleeve-studio',
		version: 1,
		model: controller.project.getModel(),
		...(cameraView && { cameraView }),
		...(armMeasurements && { armMeasurements, armGeometryVersion: 2 }),
		...(Object.keys(controller.project.bodyTattoos).length > 0 && { bodyTattoos: controller.project.bodyTattoos }),
		...(Object.keys(bodyMeasurements).length > 0 && { bodyMeasurements }),
		images: images.map(({ id, imageUrl, cutoutUrl, cutoutSourceUrl }) => ({
			id, image: imageSource(imageUrl), regions: bridge.getStoredRegions(id),
			...(cutoutUrl && { cutout: cutoutUrl }), ...(cutoutSourceUrl && { cutoutSource: cutoutSourceUrl }),
		})),
		pieces: bridge.getPlacedMeshes().filter((piece) => piece.kind === 'drapedPatch' || piece.everWrapped).map((piece) => ({
			image: imageSource((piece.texture.image as HTMLImageElement).src),
			shape: piece.sourceShape,
			contrast: piece.contrast,
			opacity: piece.opacity,
			visible: piece.visible,
			...(piece.name && { name: piece.name }),
			mesh: saveMesh(piece.mesh),
			...(piece.circular && { circular: true as const }),
			flat: piece.flatBackup ? saveMesh(piece.flatBackup) : null,
		})),
	}
}

function object(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validImage(value: unknown): value is string {
	return typeof value === 'string' && (BUILT_INS.includes(value) || IMAGE_DATA.test(value))
}

function validShape(value: unknown): boolean {
	return object(value) && Array.isArray(value.points) &&
		(value.kind === 'aarect' ? value.points.length === 2 : value.kind === 'polygon' && value.points.length >= 3) &&
		value.points.length <= 10_000 &&
		value.points.every((point) => object(point) &&
			[point.x, point.y].every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e6))
}

function finiteList(value: unknown, length: number): value is number[] {
	return Array.isArray(value) && value.length === length && value.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e6)
}

function validMesh(value: unknown): boolean {
	if (!object(value) || !Array.isArray(value.vertices)) return false
	const count = value.vertices.length / 3
	return Number.isInteger(count) && count >= 3 && count <= 250_000 &&
		finiteList(value.vertices, count * 3) && finiteList(value.uv, count * 2) &&
		Array.isArray(value.indices) && value.indices.length <= 1_500_000 && value.indices.length % 3 === 0 &&
		(value.indices.length > 0 || count % 3 === 0) &&
		value.indices.every((index) => Number.isInteger(index) && index >= 0 && index < count) &&
		finiteList(value.position, 3) && finiteList(value.rotation, 4) && finiteList(value.scale, 3) &&
		value.scale.every((n) => n > 0)
}

function validCameraView(value: unknown): value is CameraView {
	if (!object(value)) return false
	const { position, target, zoom } = value
	const isVector = (vector: unknown): vector is [number, number, number] =>
		Array.isArray(vector) && vector.length === 3 && Array.from(vector).every((axis) => typeof axis === 'number' && Number.isFinite(axis))
	if (!isVector(position) || !isVector(target) || typeof zoom !== 'number' || !Number.isFinite(zoom) || zoom <= 0) return false
	const distance = Math.hypot(position[0] - target[0], position[1] - target[1], position[2] - target[2])
	return Number.isFinite(distance) && distance > 0
}

function validBodyTattoos(value: unknown): boolean {
	return object(value) && Object.entries(value).every(([variant, entries]) =>
		(variant === 'male' || variant === 'female') && Array.isArray(entries) && entries.length <= 65535 &&
		entries.every(entry => object(entry) && typeof entry.id === 'string' && entry.id.length > 0 &&
			typeof entry.name === 'string' && entry.name.length <= 80 && typeof entry.visible === 'boolean' &&
			typeof entry.contrast === 'number' && entry.contrast >= 0 && entry.contrast <= 2 &&
			typeof entry.opacity === 'number' && entry.opacity >= 0 && entry.opacity <= 1 &&
			validImage(entry.image) && entry.image.startsWith('data:image/png;') &&
			finiteList(entry.point, 3) && finiteList(entry.orientation, 4) && Math.hypot(...entry.orientation) > 0 &&
			finiteList(entry.size, 2) && entry.size.every(size => size > 0 && size <= .8)) &&
		new Set(entries.map(entry => entry.id)).size === entries.length)
}

function projectModel(file: ProjectFile): ProjectModel {
	if (file.model) return file.model
	if (file.bodyTattoos?.male?.length) return DEFAULT_PROJECT_MODEL
	if (file.bodyTattoos?.female?.length) return { mode: 'body', variant: 'female' }
	if (file.pieces.length || file.armMeasurements) return { mode: 'arm', variant: 'male' }
	if (file.bodyMeasurements?.female && !file.bodyMeasurements.male) return { mode: 'body', variant: 'female' }
	return DEFAULT_PROJECT_MODEL
}

export function parseProject(value: unknown): ProjectFile {
	if (!object(value) || value.format !== 'tattoo-sleeve-studio' || value.version !== 1 ||
		(value.model !== undefined && (!object(value.model) || (value.model.mode !== 'arm' && value.model.mode !== 'body') ||
			(value.model.armSide !== undefined && value.model.armSide !== 'left' && value.model.armSide !== 'right') ||
			(value.model.variant !== 'male' && value.model.variant !== 'female'))) ||
		(value.cameraView !== undefined && !validCameraView(value.cameraView)) ||
		(value.armMeasurements !== undefined && !validArmMeasurements(value.armMeasurements)) ||
		(value.armGeometryVersion !== undefined && value.armGeometryVersion !== 2) ||
		(value.bodyMeasurements !== undefined && !validBodyMeasurementSettings(value.bodyMeasurements)) ||
		(value.bodyTattoos !== undefined && !validBodyTattoos(value.bodyTattoos)) ||
		!Array.isArray(value.images) || !Array.isArray(value.pieces) ||
		!value.images.every((image) => object(image) && typeof image.id === 'string' && image.id.length > 0 &&
			validImage(image.image) &&
			(image.cutout === undefined || (validImage(image.cutout) && image.cutout.startsWith("data:image/png;"))) &&
			(image.cutoutSource === undefined || (image.cutout !== undefined && validImage(image.cutoutSource) && image.cutoutSource.startsWith("data:image/png;"))) && Array.isArray(image.regions) && image.regions.every(validShape)) ||
		new Set(value.images.map((image) => image.id)).size !== value.images.length ||
		!value.pieces.every((piece) => object(piece) && validImage(piece.image) && validShape(piece.shape) &&
			typeof piece.contrast === 'number' && piece.contrast >= 0 && piece.contrast <= 2 &&
			(piece.opacity === undefined || (typeof piece.opacity === 'number' && piece.opacity >= 0 && piece.opacity <= 1)) &&
			(piece.visible === undefined || piece.visible === true || (piece.visible === false && piece.flat !== null)) &&
			(piece.name === undefined || (typeof piece.name === 'string' && piece.name.length <= 80)) &&
			(piece.circular === undefined || (piece.circular === true && piece.flat !== null && object(piece.shape) && piece.shape.kind === "aarect")) &&
			validMesh(piece.mesh) && (piece.flat === null || validMesh(piece.flat))) ||
		value.pieces.filter((piece) => piece.flat === null).length > 1) {
		throw new Error('Invalid or unsupported project file.')
	}
	return value as unknown as ProjectFile
}

export async function restoreProject(bridge: ReactBridge, file: ProjectFile, isCurrent: () => boolean): Promise<ProjectImage[]> {
	const editor = bridge.editor
	const { controller } = editor
	const pieces: Piece[] = []
	const loader = new TextureLoader()
	try {
		for (const image of file.images) {
			if (!isCurrent()) throw new Error('Project load cancelled.')
			if (!BUILT_INS.includes(image.image)) await decodeSketch(image.image)
		}
		for (const entries of Object.values(file.bodyTattoos ?? {})) {
			for (const entry of entries) {
				if (!isCurrent()) throw new Error('Project load cancelled.')
				await decodeSketch(entry.image)
			}
		}
		for (const saved of file.pieces) {
			if (!isCurrent()) throw new Error('Project load cancelled.')
			const texture = await loader.loadAsync(imageUrl(saved.image))
			const { naturalWidth, naturalHeight } = texture.image as HTMLImageElement
			const sketchAspect = naturalWidth / naturalHeight
			const snapshot = loadMesh(saved.mesh)
			const mesh = RegionMeshFactory.createMeshFromGeometry(snapshot.geometry, texture)
			RegionMeshFactory.setContrast(mesh, saved.contrast)
			RegionMeshFactory.setOpacity(mesh, saved.opacity ?? 1)
			mesh.position.copy(snapshot.position)
			mesh.quaternion.copy(snapshot.quaternion)
			mesh.scale.copy(snapshot.scale)
			const piece = new Piece({
				id: crypto.randomUUID(), kind: saved.flat ? 'drapedPatch' : 'regionMesh', mesh,
				texture, sourceShape: saved.shape, sketchAspect, stackIndex: pieces.length,
				contrast: saved.contrast, opacity: saved.opacity, visible: saved.visible, name: saved.name,
				wrapPreviewValid: null, everWrapped: true,
				flatBackup: saved.flat ? loadMesh(saved.flat) : undefined, bakeDirty: Boolean(saved.flat),
				bakedTarget: null, bakeCoverage: null,
			})
			piece.circular = saved.circular === true
			pieces.push(piece)
		}
		if (!isCurrent()) throw new Error('Project load cancelled.')
		if (file.armMeasurements && !file.armGeometryVersion) controller.migrateLegacyArmPieces(pieces, file.armMeasurements)
	} catch (error) {
		for (const piece of pieces) disposePiece(piece)
		throw error
	}

	controller.setArmSide(projectModel(file).armSide ?? 'left', false)
	controller.setArmMeasurements(file.armMeasurements ?? null, false)
	controller.project.storedCameraView = file.cameraView ?? null
	if (file.cameraView) editor.setCameraView(file.cameraView)
	replaceArmPlacements(bridge, pieces)
	controller.sketchRegionStore.clear()
	for (const image of file.images) controller.sketchRegionStore.setRegions(image.id, image.regions)
	bridge.cancelDiscard()
	bridge.closeRegionEditor()
	editor.clearBodyTattoos?.()
	controller.project.bodyTattoos = file.bodyTattoos ?? {}
	controller.project.setBodyMeasurements(file.bodyMeasurements ?? {}, false)
	await editor.restoreBodyTattoos?.()
	if (!isCurrent()) throw new Error('Project load cancelled.')
	controller.project.setModel(projectModel(file), false)
	return file.images.map(({ id, image, cutout, cutoutSource }) => ({ id, imageUrl: imageUrl(image), cutoutUrl: cutout, cutoutSourceUrl: cutoutSource }))
}

export async function clearProjectPlacements(bridge: ReactBridge): Promise<void> {
	const { editor } = bridge
	bridge.cancelDiscard()
	bridge.closeRegionEditor()
	replaceArmPlacements(bridge, [])
	editor.clearBodyTattoos?.()
	editor.controller.project.bodyTattoos = {}
	await editor.restoreBodyTattoos?.()
}

function replaceArmPlacements(bridge: ReactBridge, pieces: Piece[]): void {
	const { editor } = bridge
	const { controller } = editor
	const { placedMeshList } = controller.project
	for (const piece of placedMeshList.getAll()) {
		controller.clearWrapPreview(piece.id)
		editor.patchBaker.invalidate(piece.id)
		editor.previewScene.remove(piece.mesh)
		disposePiece(piece)
	}
	controller.cancelMeshPlacement()
	controller.setActiveTool(controller.getSelectTool())
	placedMeshList.replace(pieces)
	controller.historyController.clear()
	for (const piece of pieces) editor.previewScene.add(piece.mesh)
	bridge.setSelectedPlacedMeshId(pieces.find(piece => piece.kind === 'regionMesh')?.id ?? null)
	for (const piece of pieces) {
		if (piece.visible) editor.patchBaker.scheduleBake(piece.id)
	}
}

function disposePiece(piece: Piece): void {
	piece.mesh.geometry.dispose()
	const materials = Array.isArray(piece.mesh.material) ? piece.mesh.material : [piece.mesh.material]
	for (const material of materials) material.dispose()
	piece.texture.dispose()
	piece.flatBackup?.geometry.dispose()
	piece.bakedTarget?.forEach((target) => target.dispose())
}

export async function readSketch(file: File): Promise<ProjectImage> {
	const imageUrl = await new Promise<string>((resolve, reject) => {
		const reader = new FileReader()
		reader.onload = () => resolve(String(reader.result))
		reader.onerror = () => reject(reader.error)
		reader.readAsDataURL(file)
	})
	if (!validImage(imageUrl)) throw new Error('Unsupported sketch image format.')
	await decodeSketch(imageUrl)
	return { id: `${file.name}-${crypto.randomUUID()}`, imageUrl }
}

async function decodeSketch(url: string): Promise<void> {
	const image = new Image()
	image.src = url
	await image.decode()
}
