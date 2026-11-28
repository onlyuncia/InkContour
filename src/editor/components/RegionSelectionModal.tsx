import { GlassTooltip } from '@/components/ui/tooltip'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, TooltipPortal } from '@/components/ui/tooltip'
import { CutoutBrushPreview } from '@/editor/components/CutoutBrushPreview'
import { useReactBridgeContext } from '@/editor/hooks/useReactBridge'
import { useRegionEditorApp } from '@/editor/hooks/useRegionEditorApp'
import { useRegionEditorController } from '@/editor/hooks/useRegionEditorController'
import { extractSketch } from '@/editor/polygon/extractSketch'
import { RegionShape } from '@/editor/polygon/RegionShape'
import { PolygonToolId } from '@/editor/polygon/tools/PolygonTool'
import {
	ArrowBigDown, Save,
	ArrowLeft,
	Frame,
	Hexagon,
	SquareDashed,
	Trash2,
	WandSparkles,
	X,
} from 'lucide-react'
import type { ProjectImage } from '@/editor/main/ProjectFile'
import { useEffect, useRef, useState } from 'react'

const WHOLE_CUTOUT: RegionShape = { kind: 'aarect', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }

export function RegionSelectionModal({ images, onSaveCutout }: {
	images: ProjectImage[]; onSaveCutout: (id: string, cutoutUrl: string, sourceUrl?: string) => void
}) {
	const { t } = useEditorLanguage()
	const reactBridge = useReactBridgeContext()
	const target = reactBridge?.state.sketchEditorTarget ?? null

	const containerRef = useRef<HTMLDivElement>(null)
	const cutoutCanvasRef = useRef<HTMLCanvasElement>(null)
	const app = useRegionEditorApp(target, reactBridge, containerRef)
	const controller = useRegionEditorController(app?.controller ?? null)
	const [brushToolbar, setBrushToolbar] = useState<HTMLDivElement | null>(null)
	const stored = images.find((image) => image.id === target?.sketchId)
	const [restoreSource, setRestoreSource] = useState<string>()
	const [cutout, setCutout] = useState<string | null>(null)
	const [extracting, setExtracting] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const extraction = useRef(0)

	useEffect(() => {
		setCutout(stored?.cutoutUrl ?? null)
		setRestoreSource(stored?.cutoutSourceUrl)
		setExtracting(false)
		setError(null)
		return () => { extraction.current++ }
	}, [target])

	if (!reactBridge || !target) return null

	const onClose = () => reactBridge.closeRegionEditor()

	const handleAutoSelect = async () => {
		const request = ++extraction.current
		setExtracting(true)
		setError(null)
		try {
			const result = await extractSketch(target.sketchUrl)
			if (request === extraction.current) {
				controller?.deselectAll()
				setRestoreSource(undefined)
				setCutout(result)
			}
		} catch (cause) {
			if (request === extraction.current) {
				setError(cause instanceof Error ? cause.message : 'Could not extract the sketch.')
			}
		} finally {
			if (request === extraction.current) setExtracting(false)
		}
	}

	const handleSelectWholeImage = () => app?.selectWholeImage()

	const handleStartDrawingPolygon = () => controller?.setActiveTool(controller.getDrawPolygonTool())

	const handleStartDrawingRect = () => controller?.setActiveTool(controller.getDrawRectTool())

	const handleDeleteSelected = () => {
		if (cutout) {
			setCutout(null)
			return
		}
		controller?.deleteSelectedPolygon()
	}

	const handleCancelDrawing = () => controller?.setActiveTool(controller.getSelectTool())

	const saveCutout = () => {
		const canvas = cutoutCanvasRef.current
		if (!cutout || !canvas?.width || !canvas.height) return null
		const url = canvas.toDataURL("image/png")
		const sourceUrl = restoreSource ?? cutout
		onSaveCutout(target.sketchId, url, url === sourceUrl ? undefined : sourceUrl)
		return url
	}

	const handlePlaceOnMesh = () => {
		const region = cutout ? WHOLE_CUTOUT : app?.getSelectedNormalizedRegion()
		if (!region) {
			return
		}
		const imageUrl = cutout ? saveCutout() : target.sketchUrl
		if (!imageUrl) return
		onClose()
		const editor = reactBridge.editor
		const placement = editor.bodyStudyOpen
			? editor.bodyStudyPlacement?.(imageUrl, region, Boolean(cutout))
			: reactBridge.placeSelectedPolygonOnMesh(imageUrl, region)
		placement?.catch((error: unknown) => {
			console.error('[PolygonSelectionModal] Failed to place mesh:', error)
		})
	}

	const state = controller?.getState() ?? { polygons: [], selectedId: null, activeToolId: PolygonToolId.Select }
	const isDrawing = state.activeToolId !== PolygonToolId.Select
	

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center">
			<div className="fixed inset-0 bg-black/45" onClick={onClose} />

			<div className="relative z-50 flex h-[85dvh] w-[calc(100%-1.5rem)] max-w-4xl editor-glass-surface editor-modal-frame flex-col overflow-hidden rounded-[var(--editor-surface-radius)] border border-white/15 shadow-lg sm:w-[90vw]">
				<TooltipProvider>
					<header className="editor-modal-header">
						<div className="editor-sketch-actions flex min-w-0 flex-wrap items-center gap-1">
						{cutout ? (
							<>
								<GlassTooltip label={t("Back to original")}>
									<Button variant="ghost" size="icon" aria-label={t("Back to original")} onClick={() => setCutout(null)}>
										<ArrowLeft aria-hidden="true" />
									</Button>
								</GlassTooltip>
								<div ref={setBrushToolbar} className="contents" />
							</>
						) : <>
							<GlassTooltip label={t("Auto-select sketch")}><Button variant="ghost" size="icon" aria-label={t("Auto-select sketch")}
								onClick={handleAutoSelect} disabled={extracting || isDrawing}>
								<WandSparkles className="h-4 w-4" />
							</Button></GlassTooltip>
							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										variant="ghost"
										size="icon"
										aria-label={t("Select whole image")}
										onClick={handleSelectWholeImage}
										disabled={isDrawing}
									>
										<Frame className="h-4 w-4" />
									</Button>
								</TooltipTrigger>
								<TooltipPortal><TooltipContent side="bottom" sideOffset={7} className="z-[90] rounded-full">
									<p>{t("Select whole image")}</p>
								</TooltipContent></TooltipPortal>
							</Tooltip>
							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										variant="ghost"
										size="icon"
										aria-label={t("Select square region")}
										onClick={handleStartDrawingRect}
										disabled={isDrawing}
									>
										<SquareDashed className="h-4 w-4" />
									</Button>
								</TooltipTrigger>
								<TooltipPortal><TooltipContent side="bottom" sideOffset={7} className="z-[90] rounded-full">
									<p>{t("Select square region")}</p>
								</TooltipContent></TooltipPortal>
							</Tooltip>
							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										variant="ghost"
										size="icon"
										aria-label={t("Define area with points")}
										onClick={handleStartDrawingPolygon}
										disabled={isDrawing}
									>
										<Hexagon className="h-4 w-4" />
									</Button>
								</TooltipTrigger>
								<TooltipPortal><TooltipContent side="bottom" sideOffset={7} className="z-[90] rounded-full">
									<p>{t("Define area with points")}</p>
								</TooltipContent></TooltipPortal>
							</Tooltip>
							{isDrawing && (
								<Tooltip>
									<TooltipTrigger asChild>
										<Button
											variant="destructive"
											size="sm"
											className="h-auto min-h-8 whitespace-normal"
											onClick={handleCancelDrawing}
											id="polygon-editor-exit-tool-button"
										>
											<X className="h-4 w-4" />
											{t(state.activeToolId === PolygonToolId.DrawRect ? 'Exit rectangle tool' : 'Exit polygon tool')}
										</Button>
									</TooltipTrigger>
									<TooltipPortal><TooltipContent side="bottom" sideOffset={7} className="z-[90] rounded-full">
										<p>{t("Cancel drawing and return to selection (Esc)")}</p>
									</TooltipContent></TooltipPortal>
								</Tooltip>
							)}
							</>}

							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										variant="ghost"
										size="icon"
										onClick={handleDeleteSelected}
										disabled={!cutout && !state.selectedId}
										aria-label={t("Delete area")}
										className="text-destructive hover:text-destructive"
									>
										<Trash2 className="h-4 w-4" />
									</Button>
								</TooltipTrigger>
								<TooltipPortal><TooltipContent side="bottom" sideOffset={7} className="z-[90] rounded-full">
									<p>{t("Delete area")}</p>
								</TooltipContent></TooltipPortal>
							</Tooltip>
							{cutout && <GlassTooltip label={t("Save cutout")}>
								<Button variant="ghost" size="icon" aria-label={t("Save cutout")} onClick={() => { if (saveCutout()) onClose() }}>
									<Save aria-hidden="true" />
								</Button>
							</GlassTooltip>}
							<GlassTooltip label={t("Apply")}><Button variant="ghost" size="icon" aria-label={t("Apply")}
								onClick={handlePlaceOnMesh} disabled={extracting || (!cutout && !state.selectedId)}>
								<ArrowBigDown aria-hidden="true" />
							</Button></GlassTooltip>
						</div>
						<Button variant="ghost" size="icon" className="ml-auto shrink-0" aria-label={t('Close')} onClick={onClose}>
							<X aria-hidden="true" />
						</Button>
					</header>
				</TooltipProvider>


				<div className="relative min-h-0 flex-1 overflow-hidden bg-black/30">
					<div ref={containerRef} className={cutout ? "invisible h-full w-full" : "h-full w-full"} aria-hidden={Boolean(cutout)} />
					{(extracting || error) && (
						<p role="status" className="pointer-events-none absolute left-1/2 top-2 z-20 -translate-x-1/2 rounded-full bg-neutral-900/80 px-3 py-1.5 text-center text-sm text-neutral-200">
							{extracting ? t("Selecting sketch…") : error && t(error)}
						</p>
					)}


					{cutout && <CutoutBrushPreview cutout={cutout} canvasRef={cutoutCanvasRef} restoreSource={restoreSource} toolbarHost={brushToolbar} />}
				</div>
			</div>
		</div>
	)
}
