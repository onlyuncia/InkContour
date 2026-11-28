import { createPortal } from 'react-dom'
import { GlassTooltip } from '@/components/ui/tooltip'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import { Button } from '@/components/ui/button'
import { Brush, Eraser, Hand, Minus, Paintbrush, Plus, Redo2, Undo2 } from 'lucide-react'
import { PointerEvent, RefObject, useEffect, useRef, useState } from 'react'

type Point = { x: number; y: number }
type BrushMode = 'erase' | 'restore'
const MIN_SIZE = 4
const MAX_SIZE = 100
const SIZE_STEP = 4
const HISTORY_BYTES = 64 * 1024 * 1024
const FIT_VIEW = { zoom: 1, x: 0, y: 0 }
const MAX_ZOOM = 8

function zoomView(view: typeof FIT_VIEW, factor: number, anchor: Point = { x: 0, y: 0 }) {
	const zoom = Math.max(1, Math.min(MAX_ZOOM, view.zoom * factor))
	if (zoom === view.zoom) return view
	if (zoom === 1) return FIT_VIEW
	const ratio = zoom / view.zoom
	return { zoom, x: anchor.x + (view.x - anchor.x) * ratio, y: anchor.y + (view.y - anchor.y) * ratio }
}

export function CutoutBrushPreview({ cutout, canvasRef, toolbarHost, restoreSource }: { cutout: string; canvasRef: RefObject<HTMLCanvasElement>; toolbarHost: HTMLDivElement | null; restoreSource?: string }) {
	const { t } = useEditorLanguage()
	const [mode, setMode] = useState<BrushMode>('erase')
	const [size, setSize] = useState(32)
	const [view, setView] = useState(FIT_VIEW)
	const [skinBackground, setSkinBackground] = useState(false)
	const [hand, setHand] = useState(false)
	const [space, setSpace] = useState(false)
	const [panning, setPanning] = useState(false)
	const viewport = useRef<HTMLDivElement>(null)
	const pan = useRef<{ pointerId: number; start: Point; offset: Point } | null>(null)
	const panEnabled = hand || space || panning
	const source = useRef<HTMLImageElement | null>(null)
	const stroke = useRef<{ pointerId: number; point: Point } | null>(null)
	const cursor = useRef<HTMLSpanElement>(null)
	const undo = useRef<ImageData[]>([])
	const redo = useRef<ImageData[]>([])
	const [history, setHistory] = useState({ undo: false, redo: false })

	const changeHistory = (direction: 'undo' | 'redo') => {
		const canvas = canvasRef.current
		const ctx = canvas?.getContext('2d')
		if (!canvas || !ctx || stroke.current) return
		const from = direction === 'undo' ? undo.current : redo.current
		const to = direction === 'undo' ? redo.current : undo.current
		const snapshot = from.pop()
		if (!snapshot) return
		to.push(ctx.getImageData(0, 0, canvas.width, canvas.height))
		ctx.putImageData(snapshot, 0, 0)
		setHistory({ undo: undo.current.length > 0, redo: redo.current.length > 0 })
	}

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing || event.altKey) return
			if (event.target instanceof HTMLElement &&
				(event.target.isContentEditable || event.target.closest('textarea, select, input:not([type="range"])'))) return
			if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ') {
				event.preventDefault()
				event.stopImmediatePropagation()
				changeHistory(event.shiftKey ? 'redo' : 'undo')
				return
			}
			if (event.ctrlKey || event.metaKey || event.shiftKey) return

			if (event.code === 'Space') {
				if (event.target instanceof HTMLElement && event.target.closest('button, input, a')) return
				if (stroke.current) return
				event.preventDefault()
				setSpace(true)
				hideCursor()
				return
			}

			switch (event.code) {
				case 'KeyE':
					setMode('erase')
					break
				case 'KeyR':
					setMode('restore')
					break
				case 'BracketLeft':
					setSize((current) => Math.max(MIN_SIZE, current - SIZE_STEP))
					break
				case 'BracketRight':
					setSize((current) => Math.min(MAX_SIZE, current + SIZE_STEP))
					break
				default:
					return
			}
			event.preventDefault()
		}
		const onKeyUp = (event: KeyboardEvent) => { if (event.code === 'Space') setSpace(false) }
		const onBlur = () => setSpace(false)
		window.addEventListener('keydown', onKeyDown, true)
		window.addEventListener('keyup', onKeyUp)
		window.addEventListener('blur', onBlur)
		return () => {
			window.removeEventListener('keydown', onKeyDown, true)
			window.removeEventListener('keyup', onKeyUp)
			window.removeEventListener('blur', onBlur)
		}
	}, [canvasRef])

	useEffect(() => {
		const element = viewport.current
		if (!element) return
		const onWheel = (event: WheelEvent) => {
			event.preventDefault()
			if (stroke.current || pan.current) return
			const bounds = element.getBoundingClientRect()
			const anchor = {
				x: event.clientX - bounds.left - bounds.width / 2,
				y: event.clientY - bounds.top - bounds.height / 2,
			}
			const delta = Math.max(-1, Math.min(1, event.deltaY / 100))
			setView((current) => zoomView(current, Math.pow(1.25, -delta), anchor))
		}
		element.addEventListener('wheel', onWheel, { passive: false })
		return () => element.removeEventListener('wheel', onWheel)
	}, [])

	useEffect(() => {
		const image = new Image()
		const original = restoreSource ? new Image() : image
		if (restoreSource) original.src = restoreSource
		image.onload = () => {
			const canvas = canvasRef.current
			if (!canvas) return
			canvas.width = image.naturalWidth
			canvas.height = image.naturalHeight
			canvas.getContext('2d')?.drawImage(image, 0, 0)
			source.current = original.complete && original.naturalWidth ? original : image
			if (original !== image) original.onload = () => { source.current = original }
		}
		image.src = cutout
		return () => {
			image.onload = null
			original.onload = null
			source.current = null
			stroke.current = null
		}
	}, [cutout, canvasRef, restoreSource])

	const paint = (event: PointerEvent<HTMLCanvasElement>) => {
		const canvas = event.currentTarget
		const image = source.current
		const ctx = canvas.getContext('2d')
		if (!image || !ctx) return

		const bounds = canvas.getBoundingClientRect()
		if (!bounds.width || !bounds.height) return
		const scaleX = canvas.width / bounds.width
		const scaleY = canvas.height / bounds.height
		const point = { x: (event.clientX - bounds.left) * scaleX, y: (event.clientY - bounds.top) * scaleY }
		const previous = stroke.current?.point ?? point
		const radiusX = size * scaleX / 2
		const radiusY = size * scaleY / 2
		const steps = Math.max(1, Math.ceil(Math.hypot(point.x - previous.x, point.y - previous.y) / (Math.min(radiusX, radiusY) / 3)))
		ctx.save()
		ctx.beginPath()
		for (let step = 0; step <= steps; step++) {
			const x = previous.x + (point.x - previous.x) * step / steps
			const y = previous.y + (point.y - previous.y) * step / steps
			ctx.moveTo(x + radiusX, y)
			ctx.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2)
		}
		ctx.clip()
		ctx.clearRect(0, 0, canvas.width, canvas.height)
		if (mode === 'restore') ctx.drawImage(image, 0, 0)
		ctx.restore()
		stroke.current = { pointerId: event.pointerId, point }
	}

	const finishStroke = (event: PointerEvent<HTMLCanvasElement>) => {
		if (stroke.current?.pointerId === event.pointerId) stroke.current = null
	}

	const showCursor = (event: PointerEvent<HTMLCanvasElement>) => {
		if (!cursor.current || event.pointerType === 'touch' || panEnabled) return
		const bounds = event.currentTarget.getBoundingClientRect()
		cursor.current.hidden = event.clientX < bounds.left || event.clientX >= bounds.right ||
			event.clientY < bounds.top || event.clientY >= bounds.bottom
		const area = viewport.current?.getBoundingClientRect()
		if (!area) return
		cursor.current.style.left = `${event.clientX - area.left}px`
		cursor.current.style.top = `${event.clientY - area.top}px`
	}

	const hideCursor = () => {
		if (cursor.current) cursor.current.hidden = true
	}

	const stopPan = (event: PointerEvent<HTMLDivElement>) => {
		if (pan.current?.pointerId !== event.pointerId) return
		pan.current = null
		setPanning(false)
	}

	const focusPreviewAfterClick = (detail: number) => {
		if (detail > 0) viewport.current?.focus({ preventScroll: true })
	}

	return (
		<div className="absolute inset-0 z-10 flex flex-col bg-black/25">
			{toolbarHost && createPortal(<>

				<GlassTooltip label={`${t("Erase")} (E)`}><Button size="icon" variant={mode === 'erase' ? 'secondary' : 'ghost'}
					aria-pressed={mode === 'erase'} aria-label={t("Erase")} aria-keyshortcuts="E" onClick={() => setMode('erase')}>
					<Eraser aria-hidden="true" className="h-4 w-4" />
				</Button></GlassTooltip>
				<GlassTooltip label={`${t("Restore")} (R)`}><Button size="icon" variant={mode === 'restore' ? 'secondary' : 'ghost'}
					aria-pressed={mode === 'restore'} aria-label={t("Restore")} aria-keyshortcuts="R" onClick={() => setMode('restore')}>
					<Paintbrush aria-hidden="true" className="h-4 w-4" />
				</Button></GlassTooltip>
				<GlassTooltip label={t("Brush size")}><label className="editor-brush-size flex h-9 shrink-0 items-center gap-1 px-0 text-xs text-neutral-300">
					<span className="hidden size-9 shrink-0 items-center justify-center sm:flex">
						<Brush aria-hidden="true" className="size-4" />
					</span>
					<input type="range" className="w-12 sm:w-16" aria-label={t("Brush size")} min={MIN_SIZE} max={MAX_SIZE} value={size} aria-keyshortcuts="[ ]"
						onChange={(event) => setSize(event.target.valueAsNumber)} />
					<span aria-hidden="true" className="w-[3ch] text-center tabular-nums">{size}</span>
				</label></GlassTooltip>
				<GlassTooltip label={t("Undo stroke (Ctrl+Z)")}><Button size="icon" variant="ghost" disabled={!history.undo} aria-label={t("Undo stroke")} onClick={() => changeHistory('undo')}>
					<Undo2 aria-hidden="true" className="h-4 w-4" />
				</Button></GlassTooltip>
				<GlassTooltip label={t("Redo stroke (Ctrl+Shift+Z)")}><Button size="icon" variant="ghost" disabled={!history.redo} aria-label={t("Redo stroke")} onClick={() => changeHistory('redo')}>
					<Redo2 aria-hidden="true" className="h-4 w-4" />
				</Button></GlassTooltip>
				<GlassTooltip label={t('Zoom out')}><Button size="icon" variant="ghost" aria-label={t('Zoom out')}
					disabled={view.zoom <= 1} onClick={(event) => {
						setView((current) => zoomView(current, 1 / 1.25))
						focusPreviewAfterClick(event.detail)
					}}>
					<Minus aria-hidden="true" />
				</Button></GlassTooltip>
				<GlassTooltip label={t('Fit sketch to view')}><Button size="sm" variant="ghost" className="w-12 px-0 tabular-nums text-xs" aria-label={t('Fit sketch to view')} onClick={(event) => {
						setView(FIT_VIEW)
						focusPreviewAfterClick(event.detail)
					}}>
					{Math.round(view.zoom * 100)}%
				</Button></GlassTooltip>
				<GlassTooltip label={t('Zoom in')}><Button size="icon" variant="ghost" className="size-8" aria-label={t('Zoom in')}
					disabled={view.zoom >= MAX_ZOOM} onClick={(event) => {
						setView((current) => zoomView(current, 1.25))
						focusPreviewAfterClick(event.detail)
					}}>
					<Plus aria-hidden="true" />
				</Button></GlassTooltip>
				<GlassTooltip label={t('Pan sketch (Space)')}><Button size="icon" variant={hand ? 'secondary' : 'ghost'} aria-pressed={hand}
					aria-label={t('Pan sketch')}
					onClick={(event) => {
						hideCursor()
						setHand((enabled) => !enabled)
						focusPreviewAfterClick(event.detail)
					}}>
					<Hand aria-hidden="true" />
				</Button></GlassTooltip>
				<GlassTooltip label={t('Skin background')}><Button size="icon" variant={skinBackground ? 'secondary' : 'ghost'} aria-pressed={skinBackground}
					aria-label={t('Skin background')}
					onClick={(event) => {
						setSkinBackground((enabled) => !enabled)
						focusPreviewAfterClick(event.detail)
					}}>
					<span aria-hidden="true" className="size-3 rounded-full border border-white/40 bg-[#c79073]" />
				</Button></GlassTooltip>
			</>, toolbarHost)}
			<div ref={viewport} tabIndex={-1}
				className={`relative flex min-h-0 min-w-0 flex-1 touch-none items-center justify-center overflow-hidden p-4 outline-none ${panning ? 'cursor-grabbing' : panEnabled ? 'cursor-grab' : ''}`}
				onPointerDown={(event) => {
					event.currentTarget.focus({ preventScroll: true })
					if (!panEnabled || event.button !== 0 || pan.current || stroke.current) return
					pan.current = {
						pointerId: event.pointerId,
						start: { x: event.clientX, y: event.clientY },
						offset: { x: view.x, y: view.y },
					}
					event.currentTarget.setPointerCapture(event.pointerId)
					setPanning(true)
					hideCursor()
				}}
				onPointerMove={(event) => {
					const active = pan.current
					if (!active || active.pointerId !== event.pointerId) return
					setView((current) => ({
						zoom: current.zoom,
						x: active.offset.x + event.clientX - active.start.x,
						y: active.offset.y + event.clientY - active.start.y,
					}))
				}}
				onPointerUp={stopPan}
				onPointerCancel={stopPan}
				onLostPointerCapture={stopPan}>
				<canvas
					ref={canvasRef}
					width={0}
					height={0}
					aria-label={t("Extracted sketch preview")}
					className={`editor-cutout-canvas max-h-full max-w-full ${panEnabled ? '' : 'cursor-none'}`}
					style={{ backgroundColor: skinBackground ? '#c79073' : undefined, transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
					onPointerDown={(event) => {
						if (panEnabled || event.button !== 0 || stroke.current) return
						const canvas = event.currentTarget
						const ctx = canvas.getContext('2d')
						if (!source.current || !ctx) return
						const snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height)
						const limit = Math.max(1, Math.min(20, Math.floor(HISTORY_BYTES / snapshot.data.byteLength)))
						undo.current.push(snapshot)
						if (undo.current.length > limit) undo.current.shift()
						redo.current = []
						setHistory({ undo: true, redo: false })
						canvas.setPointerCapture(event.pointerId)
						showCursor(event)
						paint(event)
					}}
					onPointerEnter={showCursor}
					onPointerLeave={hideCursor}
					onPointerMove={(event) => {
						showCursor(event)
						if (stroke.current?.pointerId === event.pointerId) paint(event)
					}}
					onPointerUp={finishStroke}
					onPointerCancel={(event) => {
						finishStroke(event)
						hideCursor()
					}}
					onLostPointerCapture={finishStroke}
				/>
				<span ref={cursor} hidden aria-hidden="true"
					className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white shadow-[0_0_0_1px_black]"
					style={{ width: size, height: size }} />
			</div>
		</div>
	)
}
