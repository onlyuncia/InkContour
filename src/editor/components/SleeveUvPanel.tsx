import { useUvZoneMotion } from './useUvZoneMotion'
import { UvLayoutSelector } from './UvLayoutSelector'
import { Switch } from '@/components/ui/switch'
import { GlassTooltip } from '@/components/ui/tooltip'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'


import { Button } from '@/components/ui/button'

import { notificationText, useEditorLanguage } from '@/editor/EditorLanguage'

import { MapPieceTransform } from '@/editor/services/MapPieceTransform'
import type { Editor } from '@/editor/main/Editor'

import { SLEEVE_MAP_SIZE, SleeveUvPreview, type MapPoint, type MapJoin } from '@/editor/services/SleeveUvPreview'

import { Maximize2, Minimize2, Move, Crosshair, Settings2, X, Minus, Plus, RotateCcw, RotateCw, LocateFixed, Download, Check, LoaderCircle } from 'lucide-react'

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'



const zoneLabels = ['Upper arm zone', 'Forearm zone', 'Wrist zone', 'Hand and fingers', 'Shoulder UV piece']



const SETTINGS_KEY = 'tattoo-sleeve-uv-settings'

const defaultSettings = { zoom: 100, boundaries: true, sketchesOnly: false, labels: true, zoned: false, expandedZone: null as string | null, seams: false }



function loadMapSettings(): typeof defaultSettings {

	try {

		const saved: Partial<typeof defaultSettings> | null = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null')

		if (!saved) return defaultSettings

		return {

			zoom: typeof saved.zoom === 'number' && Number.isFinite(saved.zoom) ? Math.min(250, Math.max(100, saved.zoom)) : 100,

			boundaries: saved.boundaries !== false,

			sketchesOnly: saved.sketchesOnly === true,

			labels: saved.labels !== false,

			zoned: saved.zoned === true,

			expandedZone: saved.zoned && saved.expandedZone && zoneLabels.includes(saved.expandedZone) ? saved.expandedZone : null,

			seams: saved.seams === true,

		}

	} catch {

		return defaultSettings

	}

}



function MapSetting({ label, checked, disabled, onChange }: {
	label: string
	checked: boolean
	disabled?: boolean
	onChange: (checked: boolean) => void
}) {
	return (
		<label className="flex min-h-9 cursor-pointer items-center justify-between gap-3 rounded-xl px-2 py-1 text-sm hover:bg-white/5 has-[:disabled]:cursor-default">
			<span>{label}</span>
			<Switch className="editor-uv-switch" checked={checked} disabled={disabled} onCheckedChange={onChange} />
		</label>
	)
}

export function SleeveUvPanel({ editor, onClose, onReady }: { editor: Editor; onClose: () => void; onReady: (ready: boolean) => void }) {

	const { t } = useEditorLanguage()

	const [initial] = useState(loadMapSettings)

	const canvas = useRef<HTMLCanvasElement>(null)

	const header = useRef<HTMLElement>(null)
	const viewport = useRef<HTMLDivElement>(null)

	const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null)

	const skipClick = useRef(false)

	const [overviewZoom, setZoom] = useState(initial.zoom)

	const pinchAnchor = useRef<{ contentX: number; contentY: number; x: number; y: number } | null>(null)

	const boundariesRef = useRef(initial.boundaries)

	const [boundaries, setBoundaries] = useState(initial.boundaries)

	const [modelPicking, setModelPicking] = useState(false)
	const [mapEditing, setMapEditing] = useState(false)
	const [mapEditFailed, setMapEditFailed] = useState(false)
	const selected = editor.controller.getSelectedPlacedMesh()
	const canEditMap = selected?.kind === "drapedPatch" && selected.flatBackup && selected.visible &&
		!editor.controller.hasPendingPlacementPreview() && !editor.controller.getSelectTool().isFitting()
	const editingMap = Boolean(mapEditing && canEditMap && !modelPicking)
	const [coveredZones, setCoveredZones] = useState<number[]>([])
	const mapGesture = useRef<{
		pointer: number; x: number; y: number; rotate: boolean; session: MapPieceTransform;
		frame: number; moved: boolean; valid: boolean; pending: { point: MapPoint | null; radians: number } | null
	} | null>(null)

	useEffect(() => () => {
		const gesture = mapGesture.current
		if (!gesture) return
		cancelAnimationFrame(gesture.frame)
		gesture.session.finish(false)
		mapGesture.current = null
	}, [editingMap, selected?.id])

	const [sketchesOnly, setSketchesOnly] = useState(initial.sketchesOnly)

	const [isolate, setIsolate] = useState(false)

	const hoveredFinger = useRef<string | null>(null)

	const [labels, setLabels] = useState(initial.labels)

	const zoneGrid = useRef<HTMLDivElement>(null)

	const [zoned, setZoned] = useState(initial.zoned)
	const zoom = zoned ? 100 : overviewZoom

	const [expandedZone, setExpandedZone] = useState(initial.expandedZone)

	const preview = useRef<SleeveUvPreview | null>(null)

	const captureZoneMotion = useUvZoneMotion(header, viewport, zoneGrid, expandedZone)

	const [exportTarget, setExportTarget] = useState<number | null>(null)

	const [exportState, setExportState] = useState<'working' | 'ready' | 'failed' | null>(null)

	useEffect(() => {

		if (!exportState || exportState === 'working') return

		const timer = window.setTimeout(() => setExportState(null), 2600)

		return () => window.clearTimeout(timer)

	}, [exportState])



	useLayoutEffect(() => {
		const element = header.current
		const panel = element?.parentElement
		if (!element || !panel) return

		const sync = () => panel.style.setProperty("--editor-uv-header-height", element.offsetHeight + "px")
		const observer = new ResizeObserver(sync)
		sync()
		observer.observe(element)
		return () => observer.disconnect()
	}, [])

	const selectedPoint = useRef<MapPoint | null>(null)

	const [hasPoint, setHasPoint] = useState(false)

	const [focused, setFocused] = useState(false)

	const cameraBefore = useRef<{ position: number[]; target: number[] } | null>(null)

	const [checkJoins, setCheckJoins] = useState(false)

	const [joinCounts, setJoinCounts] = useState({ paired: 0, oneSided: 0 })

	const [canDownloadLayer, setCanDownloadLayer] = useState(false)

	const joins = useRef<MapJoin[]>([])

	const activeJoin = useRef<MapJoin | null>(null)

	const checkedTarget = useRef<unknown>(null)

	const seamsRef = useRef(initial.seams)

	const [seams, setSeams] = useState(initial.seams)

	const [failed, setFailed] = useState(false)




	useEffect(() => {

		try {

			localStorage.setItem(SETTINGS_KEY, JSON.stringify({ zoom: overviewZoom, boundaries, sketchesOnly, labels, zoned, expandedZone, seams }))

		} catch {

			// Settings remain available for the current session.

		}

	}, [overviewZoom, boundaries, sketchesOnly, labels, zoned, expandedZone, seams])



	const redraw = () => {

		if (!canvas.current || !preview.current) return

		preview.current.draw(canvas.current, seamsRef.current, t, true, labels && !zoned, boundariesRef.current, sketchesOnly, labels, isolate)

		if (hoveredFinger.current) preview.current.highlightFinger(canvas.current, hoveredFinger.current)

		preview.current.drawPoint(canvas.current, selectedPoint.current)

		const selected = editor.controller.getSelectedPlacedMesh()

		const target = selected?.visible && selected.opacity > 0 && selected.kind === 'drapedPatch' ? selected.bakedTarget : null

		setCanDownloadLayer(Boolean(target?.size))

		if (checkJoins) {

			if (checkedTarget.current !== target) {

				checkedTarget.current = target

				activeJoin.current = null

				joins.current = preview.current.findInkJoins()

				const oneSided = joins.current.filter(({ ink }) => ink[0] !== ink[1]).length

				setJoinCounts({ paired: joins.current.length - oneSided, oneSided })

			}

			preview.current.drawJoins(canvas.current, joins.current, activeJoin.current)

		}

		if (zoneGrid.current) {
			const covered = preview.current.coveredZones(selected)
			setCoveredZones(previous => previous.join(',') === covered.join(',') ? previous : covered)
			preview.current.drawZones(canvas.current, Array.from(zoneGrid.current.querySelectorAll('canvas')))

		}

	}



	const mapPoint = (event: MouseEvent<HTMLCanvasElement>, zone?: number) => {

		const source = event.currentTarget

		const bounds = source.getBoundingClientRect()

		return preview.current?.getMapPoint(

			(event.clientX - bounds.left) * source.width / bounds.width,

			(event.clientY - bounds.top) * source.height / bounds.height,

			zone

		) ?? null

	}



	const pickPoint = (event: MouseEvent<HTMLCanvasElement>, zone?: number) => {

		if (skipClick.current || editingMap) return

		clearHoverPoint()

		const point = mapPoint(event, zone)

		let nearest: MapPoint | null = null

		activeJoin.current = null

		if (point && !checkJoins && !editor.controller.hasPendingPlacementPreview()) {
			const layer = preview.current?.layerAt(point)
			if (layer && preview.current?.focusPoint(point)) editor.reactBridge.setSelectedPlacedMeshId(layer)
		}

		if (point && checkJoins) {

			let distance = 18

			for (const join of joins.current) {

				for (const side of join.sides) {

					const next = Math.hypot(side.x - point.x, side.y - point.y)

					if (next >= distance) continue

					distance = next

					nearest = side

					activeJoin.current = join

				}

			}

		}

		selectedPoint.current = nearest ?? point

		setHasPoint(Boolean(selectedPoint.current))

		redraw()

	}



	const startMapEdit = (event: PointerEvent<HTMLCanvasElement>) => {
		if (!editingMap || !selected?.flatBackup || event.button !== 0 || mapGesture.current) return
		event.stopPropagation()
		event.currentTarget.setPointerCapture(event.pointerId)
		setMapEditFailed(false)
		mapGesture.current = {
			pointer: event.pointerId, x: event.clientX, y: event.clientY, rotate: event.shiftKey,
			session: new MapPieceTransform(editor, selected), frame: 0, moved: false, valid: false, pending: null,
		}
	}

	const drawMapEdit = (gesture: NonNullable<typeof mapGesture.current>) => {
		gesture.frame = 0
		const update = gesture.pending
		gesture.pending = null
		if (!update) return
		const surface = update.point && preview.current?.mapSurface(update.point)
		preview.current?.drawPoint(null, null, true)
		gesture.valid = gesture.rotate || Boolean(surface)
			? gesture.session.preview(surface ?? null, update.radians) : false
		if (!gesture.valid) gesture.session.clearPreview()
	}

	const moveMapEdit = (event: PointerEvent<HTMLCanvasElement>, zone?: number) => {
		const gesture = mapGesture.current
		if (!gesture || gesture.pointer !== event.pointerId) {
			if (!editingMap) hoverMap(event, zone)
			return
		}
		event.stopPropagation()
		const dx = event.clientX - gesture.x
		if (!gesture.moved && Math.hypot(dx, event.clientY - gesture.y) < 4) return
		gesture.moved = true
		gesture.pending = {
			point: gesture.rotate ? null : mapPoint(event, zone),
			radians: gesture.rotate ? dx * Math.PI / 180 : 0,
		}
		if (!gesture.frame) gesture.frame = requestAnimationFrame(() => drawMapEdit(gesture))
	}

	const finishMapEdit = (event: PointerEvent<HTMLCanvasElement>, commit: boolean, zone?: number) => {
		const gesture = mapGesture.current
		if (!gesture || gesture.pointer !== event.pointerId) return
		event.stopPropagation()
		cancelAnimationFrame(gesture.frame)
		if (commit && gesture.moved) {
			gesture.pending = {
				point: gesture.rotate ? null : mapPoint(event, zone),
				radians: gesture.rotate ? (event.clientX - gesture.x) * Math.PI / 180 : 0,
			}
			drawMapEdit(gesture)
		}
		mapGesture.current = null
		const applied = gesture.session.finish(commit && gesture.valid)
		if (commit && gesture.moved) setMapEditFailed(!applied)
	}

	const rotateMapPiece = (degrees: number) => {
		if (!editingMap || !selected?.flatBackup || mapGesture.current) return
		const session = new MapPieceTransform(editor, selected)
		const valid = session.preview(null, degrees * Math.PI / 180)
		setMapEditFailed(!session.finish(valid))
	}

	const hoverMap = (event: PointerEvent<HTMLCanvasElement>, zone?: number) => {

		if (event.buttons || event.pointerType === 'touch') return

		const point = mapPoint(event, zone)

		if (!point) {

			clearHoverPoint()

			return

		}

		const finger = preview.current?.fingerAt(point) ?? null

		if (finger !== hoveredFinger.current) {

			hoveredFinger.current = finger

			preview.current?.highlightModelFinger(finger)

			redraw()

		}

		preview.current?.drawPoint(null, point, true)

	}



	const clearHoverPoint = () => {

		preview.current?.drawPoint(null, null, true)

		if (!hoveredFinger.current) return

		hoveredFinger.current = null

		preview.current?.highlightModelFinger(null)

		redraw()

	}



	const startPan = (event: PointerEvent<HTMLDivElement>) => {

		skipClick.current = false

		if (zoom === 100 || event.button !== 0 || event.pointerType === 'touch' ||

			!(event.target instanceof HTMLCanvasElement)) return

		const { scrollLeft, scrollTop } = event.currentTarget

		drag.current = { x: event.clientX, y: event.clientY, left: scrollLeft, top: scrollTop, moved: false }

	}



	const pan = (event: PointerEvent<HTMLDivElement>) => {

		const start = drag.current

		if (!start) return

		if ((event.buttons & 1) === 0) {

			drag.current = null

			return

		}

		const dx = event.clientX - start.x, dy = event.clientY - start.y

		if (!start.moved && Math.hypot(dx, dy) < 4) return

		if (!start.moved) event.currentTarget.setPointerCapture(event.pointerId)

		start.moved = true

		skipClick.current = true

		event.currentTarget.scrollLeft = start.left - dx

		event.currentTarget.scrollTop = start.top - dy

	}



	useEffect(() => {

		const element = viewport.current

		if (!element) return

		const pinch = (event: WheelEvent) => {

			if (!event.ctrlKey || !event.deltaY) return

			event.preventDefault()
			if (zoned) return

			const rect = element.getBoundingClientRect()

			const x = event.clientX - rect.left - element.clientLeft

			const y = event.clientY - rect.top - element.clientTop

			const scale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :

				event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? element.clientHeight : 1

			pinchAnchor.current = { x, y, contentX: (element.scrollLeft + x) / zoom, contentY: (element.scrollTop + y) / zoom }

			setZoom((current) => Math.min(250, Math.max(100, current * Math.exp(-event.deltaY * scale * 0.012))))

		}

		element.addEventListener('wheel', pinch, { passive: false })

		return () => element.removeEventListener('wheel', pinch)

	}, [zoom, zoned])



	useLayoutEffect(() => {

		const anchor = pinchAnchor.current

		pinchAnchor.current = null

		if (anchor) viewport.current?.scrollTo(anchor.contentX * zoom - anchor.x, anchor.contentY * zoom - anchor.y)

	}, [zoom])



	useEffect(() => {

		let frame = 0

		let drawn = false
		let readyFrame = 0

		try {

			preview.current = new SleeveUvPreview(editor)

		} catch {

			setFailed(true)
			onReady(true)

			return

		}

		const scheduleDraw = () => {

			if (frame) return

			frame = requestAnimationFrame(() => {

				frame = 0

				const selected = editor.controller.getSelectedPlacedMesh()

				// Keep the last baked view during an in-progress vertex drag.

				if (drawn && selected?.kind === 'drapedPatch' && selected.mesh.visible) return

				try {

					if (canvas.current && !canvas.current.getContext('2d')?.isContextLost()) {

						redraw()

						if (!drawn) readyFrame = requestAnimationFrame(() => onReady(true))
						drawn = true
						setFailed(false)

					}

				} catch {

					setFailed(true)
					onReady(true)

				}

			})

		}

		const panel = header.current?.parentElement
		const restoreCanvas = () => {
			drawn = false
			scheduleDraw()
		}
		panel?.addEventListener('contextrestored', restoreCanvas, true)
		const unsubscribe = editor.bodyTextureComposer.subscribe(scheduleDraw)
		editor.bodyTextureComposer.setSelectionHighlight(true)
		scheduleDraw()

		return () => {
			panel?.removeEventListener('contextrestored', restoreCanvas, true)
			unsubscribe()
			hoveredFinger.current = null

			editor.bodyTextureComposer.setSelectionHighlight(false)

			cancelAnimationFrame(frame)
			cancelAnimationFrame(readyFrame)

			preview.current?.dispose()

			preview.current = null

		}

	}, [editor, t, zoned, sketchesOnly, labels, isolate, checkJoins, onReady])



	useEffect(() => {

		if (!modelPicking) return

		const surface = editor.getDomElement()

		const previousCursor = surface.style.cursor

		surface.style.cursor = 'crosshair'

		let start: { x: number; y: number } | null = null

		const down = (event: globalThis.PointerEvent) => {

			if (event.button !== 0 || event.altKey) return

			event.stopImmediatePropagation()

			start = { x: event.clientX, y: event.clientY }

		}

		const up = (event: globalThis.PointerEvent) => {

			if (!start) return

			event.stopImmediatePropagation()

			const distance = Math.hypot(event.clientX - start.x, event.clientY - start.y)

			start = null

			if (distance > 5) return

			const point = preview.current?.pickModelPoint(event.clientX, event.clientY)

			setModelPicking(false)

			if (!point) return

			selectedPoint.current = point

			setHasPoint(true)

			clearHoverPoint()

			redraw()

			if (zoned && expandedZone && point.zone !== undefined) setExpandedZone(zoneLabels[point.zone])

			requestAnimationFrame(() => {

				const area = viewport.current

				const target = zoned && point.zone !== undefined ?

					zoneGrid.current?.querySelectorAll('canvas')[point.zone] : canvas.current

				if (!area || !target) return

				const local = zoned ? preview.current?.getZoneCanvasPoint(point) ?? point : point

				const view = area.getBoundingClientRect()

				const rect = target.getBoundingClientRect()

				area.scrollBy({

					left: rect.left - view.left + local.x * rect.width / target.width - view.width / 2,

					top: rect.top - view.top + local.y * rect.height / target.height - view.height / 2,

				})

			})

		}

		const cancel = (event: KeyboardEvent) => {

			if (event.key === 'Escape') setModelPicking(false)

		}

		surface.addEventListener('pointerdown', down, true)

		surface.addEventListener('pointerup', up, true)

		window.addEventListener('keydown', cancel)

		return () => {

			surface.removeEventListener('pointerdown', down, true)

			surface.removeEventListener('pointerup', up, true)

			window.removeEventListener('keydown', cancel)

			surface.style.cursor = previousCursor

		}

	}, [editor, modelPicking, zoned, expandedZone, t, sketchesOnly, labels, isolate, checkJoins])



	const toggleFocus = () => {

		if (cameraBefore.current) {

			editor.camera.position.fromArray(cameraBefore.current.position)

			editor.controls.target.fromArray(cameraBefore.current.target)

			editor.controls.update()

			cameraBefore.current = null

			setFocused(false)

			return

		}

		if (!selectedPoint.current || !preview.current) return

		const pose = { position: editor.camera.position.toArray(), target: editor.controls.target.toArray() }

		if (preview.current.focusPoint(selectedPoint.current)) {

			cameraBefore.current = pose

			setFocused(true)

		}

	}



	const downloadPng = (source: HTMLCanvasElement, filename: string) => {

		source.toBlob((blob) => {

			if (!blob) {

				setExportState('failed')

				return

			}

			const url = URL.createObjectURL(blob)

			const link = document.createElement('a')

			link.href = url

			link.download = filename

			link.click()

			setExportState('ready')

			window.setTimeout(() => URL.revokeObjectURL(url), 5000)

		}, 'image/png')

	}



	const prepareExport = (target: number, render: () => void) => {

		if (exportState === 'working') return

		setExportTarget(target)

		setExportState('working')

		requestAnimationFrame(() => requestAnimationFrame(() => {

			try { render() } catch { setExportState('failed') }

		}))

	}



	const downloadZone = (index: number) => prepareExport(index, () => {

		const source = document.createElement('canvas')

		const targets = zoneLabels.map(() => document.createElement('canvas'))

		const render = preview.current

		if (!render) throw new Error('Map unavailable')

		render.draw(source, false, t, false, false, false, sketchesOnly, false, isolate, isolate)

		render.drawZones(source, targets)

		downloadPng(targets[index], `tattoo-zone-${index + 1}.png`)

	})



	const downloadLayer = () => prepareExport(-1, () => {

		const render = preview.current

		if (!render || !canDownloadLayer) throw new Error('Layer unavailable')

		const source = document.createElement('canvas')

		render.draw(source, false, t, false, false, false, true, false, true, true)

		downloadPng(source, 'tattoo-layer.png')

	})



	const toggleSeams = () => {

		seamsRef.current = !seamsRef.current

		setSeams(seamsRef.current)

		try {

			redraw()

		} catch {

			setFailed(true)

		}

	}



	return (

		<section id="sleeve-uv-panel" data-model-picking={modelPicking} aria-label={t('2D sleeve map')}

			className={`editor-rounded-panel editor-uv-shell ${zoned && !expandedZone && !failed ? "editor-uv-fit-zones" : ""} pointer-events-auto relative flex max-h-full min-h-0 w-full min-w-0 flex-col overflow-hidden ${modelPicking ? 'max-xl:pointer-events-none max-xl:opacity-0' : ''}`}>

			<header ref={header} className="editor-uv-controls grid shrink-0 items-center gap-1 p-2">


				<h2 className="sr-only">{t('2D sleeve map')}</h2>

				<div className="editor-uv-tools flex items-center gap-1">
				<GlassTooltip label={t('Pick on 3D model')}><Button variant={modelPicking ? 'secondary' : 'ghost'} size="icon" aria-pressed={modelPicking}

					aria-label={t(modelPicking ? 'Cancel' : 'Pick on 3D model')}

					onClick={() => setModelPicking(!modelPicking)}><Crosshair aria-hidden="true" /></Button></GlassTooltip>

				<GlassTooltip label={t(focused ? 'Restore map camera' : 'Focus map point')}><Button variant={focused ? 'secondary' : 'ghost'} size="icon" disabled={!hasPoint && !focused}

					aria-label={t(focused ? 'Restore map camera' : 'Focus map point')}

					onClick={toggleFocus}><LocateFixed aria-hidden="true" /></Button></GlassTooltip>

				<Popover>

					<GlassTooltip label={t('Map display settings')}>

						<PopoverTrigger asChild>

						<Button variant="ghost" size="icon" aria-label={t('Map display settings')}>

							<Settings2 aria-hidden="true" />

						</Button>

					</PopoverTrigger>

					</GlassTooltip>

					<PopoverContent align="end" sideOffset={8} collisionPadding={8}
						className="editor-uv-settings w-[17rem] max-w-[calc(100vw-1rem)] border-white/15 p-2">
						<h3 className="px-2 pb-1.5 pt-1 text-sm font-semibold">{t('Map display settings')}</h3>
						<div role="group" aria-label={t('Map guides')} className="border-t border-white/10 pt-1">
							<p aria-hidden="true" className="px-2 pt-1 text-xs font-medium text-neutral-400">{t('Map guides')}</p>
							<MapSetting label={t('Seams')} checked={seams} disabled={failed} onChange={toggleSeams} />
							<MapSetting label={t('Zone boundaries')} checked={boundaries} onChange={(checked) => {
								boundariesRef.current = checked
								setBoundaries(checked)
								redraw()
							}} />
							<MapSetting label={t('Map labels')} checked={labels} onChange={setLabels} />
							<MapSetting label={t('Check UV joins')} checked={checkJoins} onChange={(checked) => {
								checkedTarget.current = null
								joins.current = []
								activeJoin.current = null
								setJoinCounts({ paired: 0, oneSided: 0 })
								setCheckJoins(checked)
							}} />
						</div>
						<div role="group" aria-label={t('Layers')} className="mt-1 border-t border-white/10 pt-1">
							<p aria-hidden="true" className="px-2 pt-1 text-xs font-medium text-neutral-400">{t('Layers')}</p>
							<MapSetting label={t('Sketches only')} checked={sketchesOnly} onChange={setSketchesOnly} />
							<MapSetting label={t('Show only selected layer')} checked={isolate} onChange={setIsolate} />
						</div>
						<div className="mt-1 border-t border-white/10 pt-2">
							<Button variant="ghost" size="sm" className="h-auto min-h-9 w-full justify-start whitespace-normal text-left has-[.export-check]:bg-[var(--editor-control-active)] has-[.export-check]:text-neutral-950"
								disabled={!canDownloadLayer || exportState === 'working'} onClick={downloadLayer}>
								{exportTarget === -1 && exportState === 'working' ? <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : exportTarget === -1 && exportState === 'ready' ? <Check aria-hidden="true" className="export-check" /> : <Download aria-hidden="true" />}
								{t('Download entire layer PNG')}
							</Button>
						</div>
					</PopoverContent>
				</Popover>
				{canEditMap && <GlassTooltip label={t("Edit placement on map")}>
					<Button variant={editingMap ? "secondary" : "ghost"} size="icon" aria-pressed={editingMap}
						aria-label={t("Edit placement on map")} onClick={() => {
							setModelPicking(false)
							setMapEditing(!editingMap)
							setMapEditFailed(false)
						}}><Move aria-hidden="true" /></Button>
				</GlassTooltip>}
				</div>


				<UvLayoutSelector zoned={zoned} onChange={value => {
					setZoned(value)
					if (!value) setExpandedZone(null)
				}} />
				<Button variant="ghost" size="icon" className="editor-uv-close justify-self-end" aria-label={t('Close 2D map')} onClick={onClose}>

					<X aria-hidden="true" />

				</Button>
			</header>

			<div ref={viewport} tabIndex={0} onPointerDown={startPan} onPointerMove={pan}

				onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }} aria-label={t('Arm and hand UV map')}

				className={`editor-uv-scroll min-h-0 flex-auto overflow-y-auto overscroll-contain bg-transparent p-3 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-neutral-500 ${zoned ? "editor-uv-zones-scroll overflow-x-hidden" : "overflow-x-auto pb-16"}`}>

				<div style={{ width: `${zoom}%` }} className={zoned && !expandedZone && !failed ? 'editor-uv-zone-grid-body' : zoom > 100 ? '[&_canvas]:cursor-grab [&_canvas:active]:cursor-grabbing' : undefined}>

					<canvas ref={canvas} width={SLEEVE_MAP_SIZE.width} height={SLEEVE_MAP_SIZE.height} aria-label={t('Arm and hand UV map')}

						onClick={pickPoint} onPointerDown={startMapEdit} onPointerMove={moveMapEdit}
						onPointerUp={(event) => finishMapEdit(event, true)} onPointerCancel={(event) => finishMapEdit(event, false)} onLostPointerCapture={(event) => finishMapEdit(event, false)} onPointerLeave={clearHoverPoint}

						className={failed || zoned ? 'hidden' : editingMap ? 'mx-auto block h-auto max-w-full cursor-move touch-none' : 'mx-auto block h-auto max-w-full cursor-crosshair'} />

					{zoned && !failed && (

						<div ref={zoneGrid} className={expandedZone ? 'grid grid-cols-1 gap-2' : 'editor-uv-zone-grid grid grid-cols-2 gap-2'}>

							{zoneLabels.map((label, index) => (

								<figure key={label} hidden={expandedZone !== null && expandedZone !== label}
									className={`editor-uv-zone-card min-w-0 overflow-hidden editor-glass-surface rounded-[var(--editor-surface-radius)] border ${coveredZones.includes(index) ? 'border-sky-400/80' : 'border-white/15'} ${index === 4 && !expandedZone ? 'col-span-2' : ''}`}>

									<figcaption className="flex min-h-9 items-center gap-1 border-b border-white/10 px-1.5 py-0.5">

										<button type="button" aria-expanded={expandedZone === label}

											className="flex min-w-0 flex-1 items-center justify-between gap-1 rounded-full px-2 py-1.5 text-left text-xs font-medium text-neutral-300 hover:bg-neutral-700 aria-expanded:text-white"

											onClick={(event) => {

												captureZoneMotion(event.currentTarget)
												setExpandedZone(expandedZone === label ? null : label)

											}}>

											<span className="truncate">{t(label)}</span>

											{expandedZone === label ? <Minimize2 aria-hidden="true" size={13} /> : <Maximize2 aria-hidden="true" size={13} />}

										</button>

										<Button variant="ghost" size="icon" className="size-7 shrink-0 rounded-full has-[.export-check]:bg-[var(--editor-control-active)] has-[.export-check]:text-neutral-950"

											aria-label={`${t('Download zone PNG')} · ${t(label)}`}

											disabled={exportState === 'working'} onClick={() => downloadZone(index)}>{exportTarget === index && exportState === 'working' ? <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : exportTarget === index && exportState === 'ready' ? <Check aria-hidden="true" className="export-check" /> : <Download aria-hidden="true" />}</Button>

									</figcaption>

									<div className="editor-uv-zone-image flex min-h-20 items-center justify-center p-2">

										<canvas width={1} height={1} aria-label={t(label)} onClick={(event) => pickPoint(event, index)}

											onPointerDown={startMapEdit} onPointerMove={(event) => moveMapEdit(event, index)}
											onPointerUp={(event) => finishMapEdit(event, true, index)} onPointerCancel={(event) => finishMapEdit(event, false)} onLostPointerCapture={(event) => finishMapEdit(event, false)} onPointerLeave={clearHoverPoint} className={editingMap ? "block h-auto max-w-full cursor-move touch-none" : "block h-auto max-w-full cursor-crosshair"} />

									</div>

								</figure>

							))}

						</div>

					)}

				</div>

				{failed && <p role="status" className="text-center text-sm text-neutral-300">{notificationText(t('Could not display the 2D map.'))}</p>}

			</div>


			{exportState && <p role="status" className="flex shrink-0 items-center gap-2 border-t border-neutral-800 px-3 py-2 text-xs">

				{exportState === 'working' && <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" />}

				{exportState === 'ready' && <Check size={14} />}

				{notificationText(t(exportState === 'working' ? 'Capturing…' : exportState === 'ready' ? 'Download started' : 'Could not capture the view.'))}

			</p>}

			{checkJoins && !failed && (

				<p role="status" className="shrink-0 border-t border-neutral-800 px-3 py-2 text-xs text-neutral-400">

					{joinCounts.paired + joinCounts.oneSided === 0 ? notificationText(t('No joins found on the selected layer.')) : (

						<>

							<span className="mr-3 text-orange-300">{t('Two-sided joins')} · {joinCounts.paired}</span>

							<span className="text-pink-300">{t('One-sided joins')} · {joinCounts.oneSided}</span>

						</>

					)}

				</p>

			)}

			{seams && !failed && (

				<p className="shrink-0 border-t border-neutral-800 px-3 py-2 text-xs leading-snug text-neutral-400">

					{t('Cyan marks the selected layer. Orange marks its circular seam.')}

				</p>

			)}

			<div className="relative shrink-0">
				{!zoned && <div className="editor-uv-zoom-position editor-uv-zoom-above-footer">
				<div className="editor-uv-zoom editor-glass-surface editor-uv-glass-pill flex w-max items-center gap-1 rounded-full border p-1 text-neutral-100">

					<Button variant="ghost" size="icon" aria-label={t('Zoom out')} disabled={zoom === 100}

						onClick={() => { pinchAnchor.current = null

							setZoom(Math.max(100, zoom - 25)) }}><Minus aria-hidden="true" /></Button>

					<span className="min-w-10 text-center text-xs tabular-nums">{Math.round(zoom)}%</span>

					<Button variant="ghost" size="icon" aria-label={t('Zoom in')} disabled={zoom === 250}

						onClick={() => { pinchAnchor.current = null

							setZoom(Math.min(250, zoom + 25)) }}><Plus aria-hidden="true" /></Button>

					<Button variant="ghost" size="icon" aria-label={t('Reset map zoom')}

						onClick={() => {

							pinchAnchor.current = null

							setZoom(100)

							viewport.current?.scrollTo(0, 0)

						}}><RotateCcw aria-hidden="true" /></Button>

				</div>
				</div>}

				{editingMap && <div className="flex shrink-0 items-center gap-2 border-t border-white/10 px-3 py-1">
					<p role="status" className="min-w-0 flex-1 text-xs text-neutral-300">
						{t(mapEditFailed ? "The sketch cannot be placed here" : "Drag to move the sketch. Shift + drag to rotate")}
					</p>
					<GlassTooltip label={t("Rotate sketch left")}>
						<Button variant="ghost" size="icon" aria-label={t("Rotate sketch left")} onClick={() => rotateMapPiece(-15)}>
							<RotateCcw aria-hidden="true" />
						</Button>
					</GlassTooltip>
					<GlassTooltip label={t("Rotate sketch right")}>
						<Button variant="ghost" size="icon" aria-label={t("Rotate sketch right")} onClick={() => rotateMapPiece(15)}>
							<RotateCw aria-hidden="true" />
						</Button>
					</GlassTooltip>
				</div>}
			</div>
		</section>

	)

}

