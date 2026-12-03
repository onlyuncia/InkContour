import type { Mesh } from 'three'
import { bodyUvZones, createBodyUvMaps, type BodyUvLayer } from '@/editor/services/BodyUvMaps'
import { GlassTooltip } from '@/components/ui/tooltip'
'use client'
import { animateCard } from '@/editor/components/editorMotion'
import { notificationText, useEditorLanguage } from '@/editor/EditorLanguage'
import ConfirmModal from '@/components/modals/ConfirmModal'
import { Button } from '@/components/ui/button'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ProjectSketchesPanel } from '@/editor/components/ProjectSketchesPanel'
import { useReactBridgeContext } from '@/editor/hooks/useReactBridge'
import { BODY_MEASUREMENT_FIELDS } from '@/editor/services/BodyMeasurements'
import { SLEEVE_MAP_LANDMARKS, SLEEVE_MAP_BOUNDARY_HEIGHTS, ARM_MEASUREMENT_FIELDS } from '@/editor/main/ArmMeasurements'
import { SleeveUvPreview } from '@/editor/services/SleeveUvPreview'
import { readSketch } from '@/editor/main/ProjectFile'
import { VariantComparison } from './VariantComparison'
import type { BodyVariant } from '@/editor/services/BodyMeasurements'
import type { ProjectFile, ProjectImage } from '@/editor/main/ProjectFile'
import { Camera, Check, LoaderCircle, ChevronDown, ChevronLeft, ChevronRight, Download, FolderOpen, Image, Images, PanelRightClose, Settings2, Trash2, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { zipSync } from 'fflate'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'


export type EditorPanelTab = 'media' | 'renders' | 'settings' | 'model' | 'hidden'

interface EditorPanelProps {
	fullBody: boolean
	bodyPlacementBusy: boolean
	bodySkin: Mesh | null
	bodyUvLayers: readonly BodyUvLayer[]
	variants: { id: string; name: string; snapshot: ProjectFile }[]
	onSaveVariant: (name: string) => Promise<void>
	hasWorkingCopy: boolean
	onOpenVariant: (id: string | null) => Promise<void>
	onDeleteVariant: (id: string) => Promise<void>
	onCameraSaved: () => void
	projectImages: ProjectImage[]
	updateImages: (update: (images: ProjectImage[]) => ProjectImage[]) => void
	projectStatus: string | null
	selectorHost: HTMLDivElement | null
	activeTab: EditorPanelTab
	lastVisibleTab: Exclude<EditorPanelTab, 'hidden'>
	fromHeight: number | null
	onTabChange: (tab: EditorPanelTab) => void
	modelSettingsRef: (element: HTMLDivElement | null) => void
	clearDraft?: () => Promise<void>
}

interface RenderEntry {
	id: number
	shots: { label: string; filename: string; url: string }[]
	archiveUrl?: string
}

const artistViews = ["Front view", "Right view", "Back view", "Left view", "Palm close-up", "Hand back close-up"]

const mediaPanelClass = "mt-0 min-h-0 flex-col overflow-clip data-[state=active]:flex"
const mediaHeadingClass = "shrink-0 px-3 pt-3 pb-2 text-center text-sm font-semibold leading-5 text-neutral-200"
const panelScrollClass = "editor-media-scroll min-h-0 overflow-x-hidden overflow-y-auto overscroll-y-contain px-3"
const mediaScrollClass = panelScrollClass + " [scrollbar-width:none]"

export function EditorPanel({ fullBody, bodyPlacementBusy, bodySkin, bodyUvLayers, projectImages, updateImages, projectStatus, clearDraft, selectorHost, onCameraSaved, variants, onSaveVariant, onOpenVariant, onDeleteVariant, hasWorkingCopy, activeTab, lastVisibleTab, fromHeight, onTabChange, modelSettingsRef }: EditorPanelProps) {
	const { language, setLanguage, t } = useEditorLanguage()
	const reactBridge = useReactBridgeContext()
	const cameraStored = Boolean(reactBridge?.editor.controller.project.storedCameraView)
	const [isDragging, setIsDragging] = useState(false)
	const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
	const [clearDraftConfirmOpen, setClearDraftConfirmOpen] = useState(false)
	const [imageToDelete, setImageToDelete] = useState<ProjectImage | null>(null)
	const [uploadError, setUploadError] = useState<string | null>(null)
	const fileInputRef = useRef<HTMLInputElement>(null)
	const [renders, setRenders] = useState<RenderEntry[]>([])
	const [viewing, setViewing] = useState<{ id: number; index: number } | null>(null)
	const [viewingSize, setViewingSize] = useState<{ width: number; height: number } | null>(null)
	const [renderError, setRenderError] = useState<string | null>(null)
	const [comparison, setComparison] = useState<BodyVariant | 'arm' | null>(null)
	const [variantName, setVariantName] = useState("")
	const [variantToDelete, setVariantToDelete] = useState<EditorPanelProps['variants'][number] | null>(null)
	const hidden = activeTab === 'hidden'
	const panelReveal = useRef<HTMLDivElement | null>(null)
	const panelHeightAnimation = useRef<Animation | null>(null)

	useLayoutEffect(() => {
		const element = panelReveal.current
		const from = fromHeight
		panelHeightAnimation.current?.cancel()
		panelHeightAnimation.current = null
		if (!element || from === null || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

		const to = element.getBoundingClientRect().height
		if (Math.abs(from - to) < 1) return
		const style = getComputedStyle(element)
		panelHeightAnimation.current = element.animate([{ height: from + 'px' }, { height: to + 'px' }], {
			duration: Number.parseFloat(style.getPropertyValue('--editor-uv-duration')) || 360,
			easing: style.getPropertyValue('--editor-uv-easing').trim() || 'ease-in-out',
		})
	}, [activeTab, fromHeight])

	useEffect(() => () => panelHeightAnimation.current?.cancel(), [])
	const [artistSelection, setArtistSelection] = useState(artistViews)
	const [artistFiles, setArtistFiles] = useState({ map: true, cutouts: true, measures: true })
	const hasCutouts = projectImages.some((image) => image.cutoutUrl)
	const availableViews = fullBody ? artistViews.slice(0, 4) : artistViews
	const canExportArtist = availableViews.some(label => artistSelection.includes(label)) || artistFiles.map || artistFiles.measures || (artistFiles.cutouts && hasCutouts)
	const [capturing, setCapturing] = useState<'single' | 'bundle' | 'master' | null>(null)
	const [ready, setReady] = useState<typeof capturing>(null)
	const renderOrigin = useRef<HTMLButtonElement | null>(null)
	const renderDialog = useRef<HTMLDialogElement>(null)
	const viewerAnimation = useRef<Animation | undefined>(undefined)
	useEffect(() => {
		if (!ready) return
		const timer = window.setTimeout(() => setReady(null), 2400)
		return () => window.clearTimeout(timer)
	}, [ready])

	const closeRender = (dialog: HTMLDialogElement) => {
		if (viewerAnimation.current?.playState === 'running' && viewerAnimation.current.effect?.getTiming().fill === 'forwards') return
		viewerAnimation.current?.cancel()
		const origin = renderOrigin.current
		const motion = origin && animateCard(dialog, origin.getBoundingClientRect(), true)
		if (motion) {
			viewerAnimation.current = motion
			motion.onfinish = () => dialog.close()
		} else dialog.close()
	}

	const nextRenderId = useRef(1)
	const renderUrls = useRef(new Set<string>())
	const mounted = useRef(false)
	const viewingEntry = renders.find((entry) => entry.id === viewing?.id)
	const viewingShot = viewingEntry && viewing ? viewingEntry.shots[viewing.index] : null
	const viewerWidth = viewingSize && viewingSize.height > 0
		? `min(calc(100vw - 1.5rem), 72rem, ${viewingSize.width}px, calc((100dvh - 6rem) * ${viewingSize.width / viewingSize.height}))`
		: undefined

	useLayoutEffect(() => {
		const dialog = renderDialog.current
		const image = dialog?.querySelector('img')
		if (!dialog || dialog.open || !image) return

		let cancelled = false
		const show = () => {
			if (cancelled || !dialog.isConnected || dialog.open) return
			if (!viewerWidth && image.naturalWidth && image.naturalHeight) {
				setViewingSize({ width: image.naturalWidth, height: image.naturalHeight })
				return
			}
			dialog.showModal()
			const source = renderOrigin.current
			if (source) viewerAnimation.current = animateCard(dialog, source.getBoundingClientRect())
		}
		void image.decode().then(show, show)
		return () => { cancelled = true }
	}, [viewingShot?.url, viewerWidth])

	const openRender = (id: number, index: number, button: HTMLButtonElement) => {
		renderOrigin.current = button
		const image = button.querySelector('img')
		setViewingSize(image?.naturalWidth ? { width: image.naturalWidth, height: image.naturalHeight } : null)
		setViewing({ id, index })
	}

	const stepRender = (delta: number) => {
		if (!viewing || !viewingEntry || viewingEntry.shots.length < 2) return
		const count = viewingEntry.shots.length
		setViewing({ id: viewing.id, index: (viewing.index + delta + count) % count })
	}

	useEffect(() => {
		mounted.current = true
		const urls = renderUrls.current
		return () => {
			mounted.current = false
			for (const url of urls) URL.revokeObjectURL(url)
			urls.clear()
		}
	}, [])

	const captureRender = async (kind: 'single' | 'bundle' | 'master') => {
		if (!reactBridge || capturing || reactBridge.state.blocking) return
		setReady(null)
		setCapturing(kind)
		setRenderError(null)
		try {
			const id = nextRenderId.current
			const editor = reactBridge.editor
			const bodyCapture = editor.bodyStudyCapture
			if (fullBody && (!bodySkin || !bodyCapture)) {
				setRenderError('Loading body model')
				return
			}
			const composer = editor.bodyTextureComposer
			const restoreHighlight = composer.isSelectionHighlighted()
			const controller = editor.controller
			if (kind === 'master' && (fullBody ? bodyPlacementBusy : controller.hasPendingPlacementPreview())) {
				setRenderError('Finish placing the layer first.')
				return
			}
			const applied = controller.getArmMeasurements()
			const variant = fullBody ? editor.bodyVariant?.() : undefined
			const bodyMeasurements = fullBody ? editor.bodyCurrentMeasurements?.() : undefined
			const savedTattoos = variant ? editor.controller.project.bodyTattoos[variant] ?? [] : []
			const bodyMaps = kind === 'master' && fullBody && bodySkin && (artistFiles.map || (artistFiles.measures && savedTattoos.length))
				? createBodyUvMaps(bodySkin, bodyUvLayers)
				: undefined
			let map: Promise<Blob> | undefined
			let captured: Promise<{ label: string; filename: string; blob: Blob }[]>
			if (restoreHighlight) composer.setSelectionHighlight(false)
			try {
				if (kind === 'master' && artistFiles.map) {
					if (fullBody && bodySkin) {
					map = bodyMaps?.then(({ overview }) => overview)
					} else {
						const canvas = document.createElement('canvas')
						const preview = new SleeveUvPreview(editor)
						try { preview.draw(canvas, true, t, false) }
						finally { preview.dispose() }
						map = new Promise((resolve, reject) => canvas.toBlob(blob => {
							if (blob) resolve(blob)
							else reject(new Error('Could not encode UV map'))
						}, 'image/png'))
					}
				}
				captured = fullBody
					? kind === 'single'
						? bodyCapture!.current().then(blob => [{ label: 'Render', filename: `tattoo-render-${id}.png`, blob }])
						: bodyCapture!.views(kind === 'master' ? artistSelection : undefined)
					: kind === 'single'
					? editor.captureRender().then((blob) => [{ label: 'Render', filename: `tattoo-render-${id}.png`, blob }])
					: kind === 'master'
						? Promise.all([editor.captureSleeveViews(artistSelection), editor.captureHandViews(artistSelection)]).then((sets) => sets.flat())
						: editor.captureSleeveViews()
			} finally {
				if (restoreHighlight) composer.setSelectionHighlight(true)
			}
			const [shots, mapBlob, mapData] = await Promise.all([captured, map, bodyMaps])
			if (mapBlob) shots.push({ label: '2D sleeve map', filename: fullBody ? 'body-map.png' : 'sleeve-map.png', blob: mapBlob })
			const files = kind === 'single' ? {} : Object.fromEntries(await Promise.all(shots.map(async ({ filename, blob }) => [
				filename, new Uint8Array(await blob.arrayBuffer()),
			])))
			if (kind === 'master' && artistFiles.measures && !fullBody) {
				const measurements = applied ?? controller.getDefaultArmMeasurements()
				const lines = ARM_MEASUREMENT_FIELDS.flatMap(({ key, label }) => {
					const value = measurements[key]
					return value === undefined ? [] : [`${t(label)} — ${value.toLocaleString(language)} ${t('cm')}`]
				})
				files['measurements.txt'] = new TextEncoder().encode([
					t(applied ? 'Applied arm measurements' : 'Default model measurements'),
					...lines, '', t('The UV map is a visual placement reference and is not a 1:1 print template.'),
				].join('\n'))
			}
			if (kind === 'master' && artistFiles.measures) {
				const model = variant ? t(variant === 'male' ? 'Male body' : 'Female body') : t(controller.project.getModel().armSide === 'right' ? 'Right arm' : 'Left arm')
				const cm = (value: number) => `${value.toLocaleString(language, { maximumFractionDigits: 2 })} ${t('cm')}`
				const measures = bodyMeasurements
					? BODY_MEASUREMENT_FIELDS.flatMap(({ key, label }) => {
						const value = bodyMeasurements[key]
						return value === undefined ? [] : [`${t(label)} — ${cm(value)}`]
					})
					: ARM_MEASUREMENT_FIELDS.flatMap(({ key, label }) => {
						const value = (applied ?? controller.getDefaultArmMeasurements())[key]
						return value === undefined ? [] : [`${t(label)} — ${cm(value)}`]
					})
				const scale = fullBody ? 100 : controller.getArmCentimetersPerUnit()
				const layers = variant ? savedTattoos.filter(layer => layer.visible).map((layer, index) => {
					const hitLayer = (mapData?.selection?.ids.indexOf(layer.id) ?? -1) + 1
					const zones = bodyUvZones.filter((_, zone) => hitLayer > 0 && mapData?.selection?.zones[zone].includes(hitLayer)).map(zone => t(zone))
					const [x, y, z] = layer.point.map(value => cm(value * scale))
					return [
						`${index + 1}. ${layer.name || t('Sketch')} · ${cm(layer.size[0] * scale)} × ${cm(layer.size[1] * scale)}`,
						zones.length ? `   ${t('Anatomical areas')} — ${zones.join(', ')}` : '',
						`   ${t('Anchor on model')} — X ${x}, Y ${y}, Z ${z}`,
						`   ${t('Orientation quaternion')} — ${layer.orientation.map(value => value.toFixed(4)).join(', ')}`,
					].filter(Boolean).join('\n')
				}) : controller.project.placedMeshList.getAll().filter(piece => piece.visible && piece.flatBackup && piece.kind === 'drapedPatch').map((piece, index) => {
					const flat = piece.flatBackup!
					flat.geometry.computeBoundingBox()
					const bounds = flat.geometry.boundingBox!
					const width = (bounds.max.x - bounds.min.x) * flat.scale.x * scale
					const height = (bounds.max.y - bounds.min.y) * flat.scale.y * scale
					const y = flat.position.y
					const zone = y >= controller.getSleeveLandmarkHeight(SLEEVE_MAP_BOUNDARY_HEIGHTS[0]) ? 0
						: y >= controller.getSleeveLandmarkHeight(SLEEVE_MAP_BOUNDARY_HEIGHTS[1]) ? 1 : 2
					return [
						`${index + 1}. ${piece.name || t('Sketch')} · ${cm(width)} × ${cm(height)}`,
						`   ${t('Anatomical areas')} — ${t(SLEEVE_MAP_LANDMARKS[zone].label)}`,
						`   ${t('Anchor on model')} — X ${cm(flat.position.x * scale)}, Y ${cm(y * scale)}, Z ${cm(flat.position.z * scale)}`,
					].join('\n')
				})
				files['placement.txt'] = new TextEncoder().encode([
					t('Placement report'), model, '', t('Model measurements'), ...measures, '', t('Placed sketches'),
					...layers, '', t('Included views'), ...shots.map(shot => `${t(shot.label)} — ${shot.filename}`),
					'', t('The UV map is a visual placement reference and is not a 1:1 print template.'),
				].join('\n'))
			}
			if (kind === 'master' && artistFiles.cutouts) {
				let number = 0
				for (const { id: imageId, cutoutUrl } of projectImages) {
					if (!cutoutUrl) continue
					const filename = imageId.replace(/-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, '')
						.replace(/.[^.]+$/, '').replace(/[\/:*?"<>|]/g, '_').slice(0, 80) || 'sketch'
					const raw = atob(cutoutUrl.slice(cutoutUrl.indexOf(',') + 1))
					files['sketches/' + ++number + '-' + filename + '.png'] = Uint8Array.from(raw, (character) => character.charCodeAt(0))
				}
			}
			const archive = kind === 'single' ? null : zipSync(files, { level: 0 })
			if (!mounted.current) return
			const makeUrl = (blob: Blob) => {
				const url = URL.createObjectURL(blob)
				renderUrls.current.add(url)
				return url
			}
			const entry: RenderEntry = {
				id,
				shots: shots.map(({ label, filename, blob }) => ({ label, filename, url: makeUrl(blob) })),
				archiveUrl: archive ? makeUrl(new Blob([new Uint8Array(archive)], { type: 'application/zip' })) : undefined,
			}
			if (kind === 'master' && entry.archiveUrl) {
				const link = document.createElement('a')
				link.href = entry.archiveUrl
				link.download = `inkcontour-artist-${id}.zip`
				link.click()
			}
			setReady(kind)
			nextRenderId.current++
			if (entry.shots.length) setRenders((current) => [entry, ...current])
			else if (entry.archiveUrl) window.setTimeout(() => {
				URL.revokeObjectURL(entry.archiveUrl!)
				renderUrls.current.delete(entry.archiveUrl!)
			}, 5000)
		} catch {
			if (mounted.current) setRenderError('Could not capture the view.')
		} finally {
			if (mounted.current) setCapturing(null)
		}
	}

	const removeRender = ({ id, shots, archiveUrl }: RenderEntry) => {
		setRenders((current) => current.filter((render) => render.id !== id))
		const urls = shots.map((shot) => shot.url)
		if (archiveUrl) urls.push(archiveUrl)
		for (const url of urls) {
			renderUrls.current.delete(url)
			URL.revokeObjectURL(url)
		}
	}

	const handleDeleteClick = (imageId: string) => {
		const image = projectImages.find((currentImage) => currentImage.id === imageId)
		if (!image) {
			throw new Error(`Cannot open delete confirmation: "${imageId}" not found`)
		}
		setImageToDelete(image)
		setDeleteConfirmOpen(true)
	}

	const handleConfirmDelete = () => {
		if (imageToDelete) {
			const removed = imageToDelete
			const index = projectImages.findIndex((image) => image.id === removed.id)
			const remove = () => updateImages((images) => images.filter((image) => image.id !== removed.id))
			const history = reactBridge?.editor.controller.historyController
			if (history && index >= 0) {
				history.execute({
					execute: remove,
					undo: () => updateImages((images) => [
						...images.slice(0, index), removed, ...images.slice(index),
					]),
					isUndoable: () => true,
				})
			} else remove()
			setImageToDelete(null)
		}
		setDeleteConfirmOpen(false)
	}

	const handleDeleteCancel = () => {
		setDeleteConfirmOpen(false)
		setImageToDelete(null)
	}

	const onProjectImageDelete = handleDeleteClick
	const onProjectImageClick = (image: ProjectImage) =>
		reactBridge?.openRegionEditor(image.id, image.imageUrl)

	const onFilesSelected = async (files: FileList | null) => {
		if (!files || files.length === 0) {
			return
		}
		setUploadError(null)
		const results = await Promise.allSettled(Array.from(files, readSketch))
		const uploadedImages = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
		if (uploadedImages.length > 0) {
			updateImages((images) => [...images, ...uploadedImages])
		}
		if (results.some((result) => result.status === 'rejected')) {
			setUploadError('Some sketch images could not be opened.')
		}
	}

	const onDragOver = (e: React.DragEvent) => {
		e.preventDefault()
		setIsDragging(true)
	}

	const onDragLeave = (e: React.DragEvent) => {
		e.preventDefault()
		setIsDragging(false)
	}

	const onDrop = (e: React.DragEvent) => {
		e.preventDefault()
		setIsDragging(false)
		onFilesSelected(e.dataTransfer.files).catch((error: unknown) => {
			const message = error instanceof Error ? error.message : String(error)
			setUploadError(message)
		})
	}

	return (
		<section
			data-id="editor-panel"
			className="max-h-[36dvh] w-full shrink-0 overflow-hidden md:h-full md:max-h-none"
		>
			{viewing && viewingEntry && viewingShot && (
				<dialog aria-labelledby="render-viewer-title"
					ref={renderDialog}
					style={{ width: viewerWidth }}
					className="fixed inset-0 m-auto w-fit max-w-[calc(100%-1.5rem)] editor-glass-surface editor-modal-frame editor-render-viewer overflow-hidden rounded-2xl border border-white/15 p-0 text-neutral-100 backdrop:bg-black/45"
					onClose={() => { viewerAnimation.current = undefined; setViewing(null) }}
					onCancel={(event) => { event.preventDefault(); closeRender(event.currentTarget) }}
					onClick={(event) => { if (event.target === event.currentTarget) closeRender(event.currentTarget) }}
					onKeyDown={(event) => {
						if (event.key === 'Escape') {
							event.preventDefault()
							closeRender(event.currentTarget)
							return
						}
						if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
							event.preventDefault()
							stepRender(event.key === 'ArrowLeft' ? -1 : 1)
						}
					}}>
					<div className="flex max-h-[calc(100dvh-1.5rem)] flex-col">
						<header className="editor-modal-header flex-wrap justify-between">
							<h2 id="render-viewer-title" className="px-1 text-sm font-medium">
								{viewingEntry.archiveUrl ? t(viewingShot.label) : `${t('Render')} ${viewing.id}`}
							</h2>
							<div className="flex items-center gap-1">
								{viewingEntry.archiveUrl && (
									<>
										<Button type="button" size="icon" variant="ghost" className="editor-glass-surface border" aria-label={t('Previous view')} onClick={() => stepRender(-1)}>
											<ChevronLeft aria-hidden="true" />
										</Button>
										<span className="text-xs tabular-nums text-neutral-400">{viewing.index + 1} / {viewingEntry.shots.length}</span>
										<Button type="button" size="icon" variant="ghost" className="editor-glass-surface border" aria-label={t('Next view')} onClick={() => stepRender(1)}>
											<ChevronRight aria-hidden="true" />
										</Button>
									</>
								)}
								<GlassTooltip label={t('Download PNG')}>
									<Button asChild size="icon" variant="ghost">
									<a href={viewingShot.url} download={viewingShot.filename} aria-label={t('Download PNG')}>
										<Download aria-hidden="true" />
									</a>
								</Button>
								</GlassTooltip>
								<Button type="button" size="icon" variant="ghost" className="editor-glass-surface" aria-label={t('Close')} autoFocus
									onClick={(event) => { const dialog = event.currentTarget.closest('dialog'); if (dialog) closeRender(dialog) }}>
									<X aria-hidden="true" />
								</Button>
							</div>
						</header>
						<div className="min-h-0 bg-neutral-900">
							<img src={viewingShot.url} alt={t(viewingShot.label)}
								onLoad={(event) => {
									const image = event.currentTarget
									setViewingSize((size) => size?.width === image.naturalWidth && size.height === image.naturalHeight
										? size : { width: image.naturalWidth, height: image.naturalHeight })
								}}
								className="block h-auto w-full" />
						</div>
					</div>
				</dialog>
			)}
			<ConfirmModal
				isOpen={clearDraftConfirmOpen}
				title={t('Clear the local draft?')}
				description={t('The local draft, saved variants and sketches placed on all models will be removed.')}
				confirmText={t('Clear draft')}
				cancelText={t('Cancel')}
				confirmVariant="danger"
				onCancel={() => setClearDraftConfirmOpen(false)}
				onConfirm={() => {
					setClearDraftConfirmOpen(false)
					void clearDraft?.()
				}}
			/>
			<ConfirmModal isOpen={variantToDelete !== null}
				title={t('Delete project variant?')}
				description={variantToDelete?.name ?? ''}
				confirmText={t('Delete variant')}
				cancelText={t('Cancel')}
				confirmVariant="danger"
				onCancel={() => setVariantToDelete(null)}
				onConfirm={() => {
					if (variantToDelete) void onDeleteVariant(variantToDelete.id)
					setVariantToDelete(null)
				}}
			/>
			<Tabs value={activeTab} onValueChange={tab => onTabChange(tab as EditorPanelTab)} className="flex h-full max-h-[36dvh] min-h-0 flex-col md:max-h-none">
				{selectorHost && createPortal(
					<TabsList className="editor-toolbar-tabs relative grid items-stretch rounded-none bg-transparent p-0 ring-0">
						<span aria-hidden="true" hidden={activeTab === 'model'} className="editor-media-pill pointer-events-none absolute inset-y-0 left-0 w-[var(--editor-toolbar-button-size)] rounded-full bg-[var(--editor-control-active)] transition-transform duration-200 motion-reduce:transition-none"
							style={{ transform: `translateX(calc((var(--editor-toolbar-button-size) + var(--editor-toolbar-gap)) * ${['media', 'renders', 'settings', 'hidden'].indexOf(activeTab)}))` }} />
						<TabsTrigger value="media" aria-label={t("Sketches")} className="relative min-w-0 gap-1.5 whitespace-normal px-1.5 text-center leading-tight data-[state=active]:bg-transparent">
							<Image aria-hidden="true" className="size-4 shrink-0" />
						</TabsTrigger>
						<TabsTrigger value="renders" aria-label={t("Renders")} className="relative min-w-0 gap-1.5 whitespace-normal px-1.5 text-center leading-tight data-[state=active]:bg-transparent">
							<Camera aria-hidden="true" className="size-4 shrink-0" />
						</TabsTrigger>
						<TabsTrigger value="settings" aria-label={t("Settings")} className="relative min-w-0 gap-1.5 whitespace-normal px-1.5 text-center leading-tight data-[state=active]:bg-transparent">
							<Settings2 aria-hidden="true" className="size-4 shrink-0" />
						</TabsTrigger>
						<TabsTrigger value="hidden" className="relative self-center justify-self-center rounded-full p-0 data-[state=active]:bg-transparent"
							aria-label={t('Hide media panel content')}>
							<PanelRightClose size={17} aria-hidden="true" />
						</TabsTrigger>
					</TabsList>, selectorHost)}
				{activeTab !== 'hidden' && projectStatus && <p role="status" className="px-3 pt-2 text-xs text-neutral-300">{notificationText(t(projectStatus))}</p>}

				<div className="editor-media-reveal min-h-0" aria-hidden={hidden} ref={(node) => {
					panelReveal.current = node
					if (node) node.inert = hidden
				}}>
					<div className="editor-rounded-panel editor-media-shell flex min-h-0 flex-col overflow-clip">
					<section id="editor-model-panel" aria-labelledby="editor-model-panel-title"
						className={activeTab === 'model' || (hidden && lastVisibleTab === 'model') ? 'flex min-h-0 flex-col overflow-clip' : 'hidden'}>
						<h2 id="editor-model-panel-title" className={mediaHeadingClass}>{t('Model settings')}</h2>
						<div ref={modelSettingsRef} className={panelScrollClass + ' space-y-3 pt-2 pb-4 [scrollbar-width:thin]'} />
					</section>
					<TabsContent value="media" forceMount
							className={mediaPanelClass + (hidden && lastVisibleTab === "media" ? " flex" : " data-[state=inactive]:hidden")}>
						<h2 className={mediaHeadingClass}>{t("Sketches")}</h2>
						<div className={mediaScrollClass + " space-y-6 pt-2 pb-4"}>
							<ProjectSketchesPanel
								projectImages={projectImages}
								onImageDelete={onProjectImageDelete}
								onImageClick={onProjectImageClick}
								onFilesSelected={(files) => {
									onFilesSelected(files).catch((error: unknown) => {
										const message = error instanceof Error ? error.message : String(error)
										setUploadError(message)
									})
								}}
								onDragOver={onDragOver}
								onDragLeave={onDragLeave}
								onDrop={onDrop}
								isDragging={isDragging}
								fileInputRef={fileInputRef}
							/>
							{uploadError ? <p className="text-xs text-red-400">{t(uploadError)}</p> : null}

							<ConfirmModal
								isOpen={deleteConfirmOpen}
								title={t("Delete image?")}
								description={t("This removes the image from this runtime session.")}
								confirmText={t("Delete")}
								cancelText={t("Cancel")}
								confirmVariant="danger"
								onCancel={handleDeleteCancel}
								onConfirm={handleConfirmDelete}
							/>
						</div>
					</TabsContent>

					<TabsContent value="renders" forceMount
							className={mediaPanelClass + (hidden && lastVisibleTab === "renders" ? " flex" : " data-[state=inactive]:hidden")}>
						<h2 className={mediaHeadingClass}>{t("Renders")}</h2>
						<div className={mediaScrollClass + " space-y-3 pt-2 pb-4"}>
							<Button className="h-auto min-h-9 w-full whitespace-normal rounded-full bg-[var(--editor-control-muted)] text-neutral-200 hover:bg-neutral-700 has-[.export-check]:bg-[var(--editor-control-active)] has-[.export-check]:text-neutral-950"
								disabled={!reactBridge || (fullBody && !bodySkin) || reactBridge.state.blocking || capturing !== null}
								onClick={() => void captureRender('single')}>
								{ready === 'single' ? <Check aria-hidden="true" className="export-check" /> : capturing === 'single' ? <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <Camera aria-hidden="true" />}
								{t(capturing === 'single' ? 'Capturing…' : ready === 'single' ? 'Render ready' : 'Capture current view')}
							</Button>
							<Button variant="outline" className="h-auto min-h-9 w-full whitespace-normal rounded-full text-neutral-200 has-[.export-check]:bg-[var(--editor-control-active)] has-[.export-check]:text-neutral-950"
								disabled={!reactBridge || (fullBody && !bodySkin) || reactBridge.state.blocking || capturing !== null}
								onClick={() => void captureRender('bundle')}>
								{ready === 'bundle' ? <Check aria-hidden="true" className="export-check" /> : capturing === 'bundle' ? <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <Images aria-hidden="true" />}
								{t(capturing === 'bundle' ? 'Capturing…' : ready === 'bundle' ? 'Render ready' : 'Capture 4 views')}
							</Button>
							<Button variant="outline" className="h-auto min-h-9 w-full whitespace-normal rounded-full text-neutral-200 has-[.export-check]:bg-[var(--editor-control-active)] has-[.export-check]:text-neutral-950"
								disabled={!canExportArtist || !reactBridge || (fullBody && (!bodySkin || bodyPlacementBusy)) || reactBridge.state.blocking || capturing !== null}
								onClick={() => void captureRender('master')}>
								{ready === 'master' ? <Check aria-hidden="true" className="export-check" /> : capturing === 'master' ? <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <Download aria-hidden="true" />}
								{t(capturing === 'master' ? 'Capturing…' : ready === 'master' ? 'Download started' : 'Export for tattoo artist')}
							</Button>
							<details className="rounded-xl border border-white/10 px-2 py-1.5 text-sm">
								<summary className="cursor-pointer py-1 text-neutral-300">{t('Artist export contents')}</summary>
								<div className="grid gap-1 pt-1">
									{availableViews.map((label) => <label key={label} className="flex items-center justify-between gap-2 py-1 text-xs">
										{t(label)}
										<Switch checked={artistSelection.includes(label)} disabled={capturing !== null}
											onCheckedChange={(checked) => setArtistSelection((current) => checked ? [...current, label] : current.filter((item) => item !== label))} />
									</label>)}
									<div className="border-t border-white/10 pt-1">
										{([
											['map', '2D sleeve map'], ['cutouts', 'Transparent sketch PNGs'], ['measures', 'Placement report'],
										] as const).map(([key, label]) => <label key={key} className="flex items-center justify-between gap-2 py-1 text-xs">
											{t(label)}
											<Switch checked={artistFiles[key] && (key !== 'cutouts' || hasCutouts)}
												disabled={capturing !== null || (key === 'cutouts' && !hasCutouts)}
												onCheckedChange={(checked) => setArtistFiles((current) => ({ ...current, [key]: checked }))} />
										</label>)}
									</div>
								</div>
							</details>
							{renderError && <p role="status" className="text-xs text-red-400">{notificationText(t(renderError))}</p>}
							{renders.length === 0 && <p className="text-xs text-neutral-400">{notificationText(t("No renders yet."))}</p>}
							{renders.map((entry) => (
								<div key={entry.id} className="relative overflow-hidden rounded-2xl border border-white/15 bg-black/10">
									{entry.archiveUrl ? (
										<div className="grid grid-cols-2 gap-1 p-1">
											{entry.shots.map(({ label, filename, url }, index) => (
												<figure key={filename} className="overflow-hidden rounded-xl bg-neutral-900">
													<button type="button" aria-label={`${t('Open render')} · ${t(label)}`}
														className="block w-full cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-2"
														onClick={(event) => openRender(entry.id, index, event.currentTarget)}>
														<img src={url} alt={t(label)} className="block h-auto w-full" />
													</button>
													<figcaption className="px-1.5 py-1 text-xs text-neutral-300">{t(label)}</figcaption>
												</figure>
											))}
										</div>
									) : (
										<button type="button" aria-label={`${t('Open render')} ${entry.id}`}
											className="block w-full cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-2"
											onClick={(event) => openRender(entry.id, 0, event.currentTarget)}>
											<img src={entry.shots[0].url} alt={`${t('Render')} ${entry.id}`} className="block h-auto w-full" />
										</button>
									)}
									<div className="flex min-h-9 items-center justify-between gap-2 border-t border-white/10 bg-white/[.03] py-0.5 pl-2 pr-1">
										<span className="truncate text-xs text-neutral-300">{entry.archiveUrl ? t("View set") : t(entry.shots[0].label)}</span>
										<div className="flex shrink-0 items-center gap-0.5">
											<GlassTooltip label={t(entry.archiveUrl ? 'Download ZIP' : 'Download PNG')}><Button asChild size="icon" variant="ghost" className="size-8">
												<a aria-label={t(entry.archiveUrl ? 'Download ZIP' : 'Download PNG')} href={entry.archiveUrl ?? entry.shots[0].url}
													download={entry.archiveUrl ? `inkcontour-views-${entry.id}.zip` : entry.shots[0].filename}>
													<Download aria-hidden="true" />
												</a>
											</Button></GlassTooltip>
											<GlassTooltip label={t(entry.archiveUrl ? "Remove view set" : "Remove render")}>
												<Button size="icon" variant="ghost" className="size-8" aria-label={`${t(entry.archiveUrl ? 'Remove view set' : 'Remove render')} ${entry.id}`}
												onClick={() => removeRender(entry)}>
												<Trash2 aria-hidden="true" />
											</Button>
											</GlassTooltip>
										</div>
									</div>
								</div>
							))}
						</div>
					</TabsContent>

					<TabsContent value="settings" forceMount
							className={mediaPanelClass + (hidden && lastVisibleTab === "settings" ? " flex" : " data-[state=inactive]:hidden")}>
						<h2 className={mediaHeadingClass}>{t("Settings")}</h2>
						<div className={mediaScrollClass + " space-y-4 pt-2 pb-6"}>
							<section className="space-y-2" aria-label={t("Interface")}>
								<h3 className="text-xs font-medium text-neutral-400">{t("Interface")}</h3>
								<div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-1 text-sm text-neutral-300">
									<span>{t('Language')}</span>
									<Popover>
										<PopoverTrigger asChild>
											<Button variant="outline" size="sm" className="w-28 justify-between border-white/15 px-3"
												aria-label={t('Language') + ': ' + (language === 'ru' ? 'Русский' : 'English')}>
												{language === 'ru' ? 'Русский' : 'English'}
												<ChevronDown aria-hidden="true" className="size-3 opacity-70" />
											</Button>
										</PopoverTrigger>
										<PopoverContent align="end" className="editor-language-menu grid w-32 gap-1.5 p-1.5">
											{(['en', 'ru'] as const).map((option) => (
												<PopoverClose key={option} asChild>
													<Button variant="ghost" size="sm" lang={option} aria-pressed={language === option}
														className="w-full justify-between px-3 aria-pressed:bg-white/10"
														onClick={() => setLanguage(option)}>
														{option === 'ru' ? 'Русский' : 'English'}
														{language === option && <Check aria-hidden="true" className="size-3" />}
													</Button>
												</PopoverClose>
											))}
										</PopoverContent>
									</Popover>
								</div>
							</section>
							<section className="space-y-2 border-t border-white/10 pt-3" aria-label={t('Project variants')}>
								<h3 className="text-xs font-medium text-neutral-400">{t('Project variants')}</h3>
								{variants.length > 1 && <Button size="sm" variant="outline" className="w-full"
									disabled={!clearDraft || !reactBridge || reactBridge.state.blocking || (fullBody && bodyPlacementBusy)}
									onClick={() => setComparison(fullBody ? reactBridge?.editor.bodyVariant?.() ?? null : 'arm')}>
									{t('Compare variants')}
								</Button>}
								{comparison && reactBridge && variants.length > 1 && <VariantComparison editor={reactBridge.editor}
									variants={variants} model={comparison} onClose={() => setComparison(null)} />}
								<form className="flex flex-wrap gap-1.5" onSubmit={(event) => {
									event.preventDefault()
									void onSaveVariant(variantName)
								}}>
									<input value={variantName} maxLength={60} aria-label={t('Variant name')} placeholder={t('Variant name')}
										className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/20 px-2 text-sm"
										onChange={(event) => setVariantName(event.target.value)} />
									<Button size="sm" variant="outline" type="submit"
										disabled={!variantName.trim() || !clearDraft || (fullBody ? bodyPlacementBusy : reactBridge?.editor.controller.hasPendingPlacementPreview())}>
										{t('Save variant')}
									</Button>
								</form>
								{hasWorkingCopy && <Button size="sm" variant="outline" className="w-full"
									disabled={!clearDraft || (fullBody ? bodyPlacementBusy : reactBridge?.editor.controller.hasPendingPlacementPreview())}
									onClick={() => void onOpenVariant(null)}>{t("Return to working copy")}</Button>}
								{variants.length > 0 && <ul className="space-y-1">
									{variants.map((variant) => (
										<li key={variant.id} className="flex items-center gap-1">
											<Button size="sm" variant="ghost" className="min-w-0 flex-1 justify-start"
												disabled={!clearDraft || (fullBody ? bodyPlacementBusy : reactBridge?.editor.controller.hasPendingPlacementPreview())}
												onClick={() => void onOpenVariant(variant.id)}>
												<FolderOpen aria-hidden="true" /><span className="truncate">{variant.name}</span>
											</Button>
											<GlassTooltip label={t('Delete variant')}>
												<Button size="icon" variant="ghost" className="size-8 shrink-0" disabled={!clearDraft}
													aria-label={t('Delete variant') + ' · ' + variant.name}
													onClick={() => setVariantToDelete(variant)}>
													<Trash2 aria-hidden="true" />
												</Button>
											</GlassTooltip>
										</li>
									))}
								</ul>}
							</section>
							<section className="space-y-2 border-t border-white/10 pt-3" aria-label={t("Camera")}>
								<h3 className="text-xs font-medium text-neutral-400">{t("Camera")}</h3>
								<Button variant="secondary" className="h-auto min-h-9 w-full whitespace-normal text-center leading-snug"
									disabled={!reactBridge || reactBridge.state.blocking} onClick={() => {
										if (!reactBridge) return
										reactBridge.storeCameraView()
										onCameraSaved()
									}}>
									{t("Store camera position")}
								</Button>
								{cameraStored && <Marker className="flex">
									<MarkerIcon>
										<Check className="w-4 h-4" />
									</MarkerIcon>
									<MarkerContent>{t("Stored")}</MarkerContent>
								</Marker>}
								<Button variant="secondary" className="h-auto min-h-9 w-full whitespace-normal text-center leading-snug"
									disabled={!reactBridge || reactBridge.state.blocking} onClick={() => reactBridge?.editor.resetView()}>
									{t("Reset camera")}
								</Button>
								<p className="text-xs text-neutral-400">{t("The saved camera position is restored when you open the project.")}</p>
							</section>
							<div className="border-t border-white/10 pt-3">
								<Button variant="outline" className="h-auto min-h-9 w-full justify-start whitespace-normal border-white/10 text-neutral-300 hover:border-red-400/35 hover:bg-red-950/35 hover:text-red-200"
									disabled={!clearDraft || reactBridge?.state.placementPreparing} onClick={() => setClearDraftConfirmOpen(true)}>
									<Trash2 aria-hidden="true" />
									{t('Clear draft')}
								</Button>
							</div>
						</div>
					</TabsContent>
					</div>
				</div>
			</Tabs>
		</section>
	)
}
