import ConfirmModal from '@/components/modals/ConfirmModal'
import { Button } from '@/components/ui/button'
import { Toggle } from '@/components/ui/toggle'
import { GlassTooltip, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { StampToolBar } from '@/editor/components/StampToolBar'
import { ViewSettings } from '@/editor/components/ViewSettings'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import { useReactBridgeContext } from '@/editor/hooks/useReactBridge'
import { useEditorStore } from '@/editor/store/editorStore'
import type { BodyTattooState } from '@/editor/services/BodyStudy'
import { ArrowDownToLine, ArrowUpFromLine, X, ArrowLeft, Circle, CircleOff, FolderOpen, Grid2X2, Map as MapIcon, Redo2, Rotate3d, RotateCcw, Save, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

interface Props {
	projectReady: boolean
	autoRotate: boolean
	onAutoRotateChange: (value: boolean) => void
	saveProject: () => void
	openProject: (file: File, confirmReplace: () => boolean) => Promise<void>
	uvOpen: boolean
	uvRequested: boolean
	bodyTattooState: BodyTattooState
	fullBody: boolean
	onToggleUv: () => void
	mediaSelectorRef: (element: HTMLDivElement | null) => void
}

const defaultHistoryState: { canUndo: boolean; canRedo: boolean } = { canUndo: false, canRedo: false }

const EditorToolbar: React.FC<Props> = ({ projectReady, autoRotate, onAutoRotateChange, saveProject, openProject, uvOpen, uvRequested, bodyTattooState, fullBody, onToggleUv, mediaSelectorRef }) => {
	const { t } = useEditorLanguage()
	const [deleteBodyConfirmOpen, setDeleteBodyConfirmOpen] = useState(false)
	const projectInput = useRef<HTMLInputElement>(null)
	const actions = useRef<HTMLDivElement>(null)
	const editor = useEditorStore((state) => state.editor)
	const hoverPlate = useRef<HTMLSpanElement>(null)
	const tooltip = useRef<HTMLDivElement>(null)
	const tipText = useRef<HTMLSpanElement>(null)
	const hoveredButton = useRef<HTMLButtonElement | null>(null)
	const hoverFrame = useRef<number | null>(null)

	useEffect(() => () => {
		if (hoverFrame.current !== null) cancelAnimationFrame(hoverFrame.current)
	}, [])

	const updateHover = (button: HTMLButtonElement | null) => {
		if (hoveredButton.current === button) return
		hoveredButton.current = button
		if (hoverFrame.current !== null) return
		hoverFrame.current = requestAnimationFrame(() => {
			hoverFrame.current = null
			const moving = actions.current?.closest('[data-uv-moving="true"]')
			const target = moving ? null : hoveredButton.current
			if (moving) hoveredButton.current = null
			const plate = hoverPlate.current
			const bubble = tooltip.current
			const text = tipText.current
			if (!plate || !bubble || !text) return
			const label = target?.getAttribute('aria-label')
			bubble.dataset.open = String(Boolean(target && label))
			plate.dataset.open = String(Boolean(target && label))
			plate.dataset.disabled = String(Boolean(target?.disabled))
			if (!target || !label) return
			const bar = actions.current
			if (!bar) return
			const bounds = bar.getBoundingClientRect()
			const rect = target.getBoundingClientRect()
			const originX = bounds.left + bar.clientLeft, originY = bounds.top + bar.clientTop
			const x = rect.left - originX, y = rect.top - originY
			const { width, height } = rect
			plate.style.transform = `translate3d(${x}px, ${y}px, 0)`
			plate.style.width = `${width}px`
			plate.style.height = `${height}px`
			text.textContent = label
			const bubbleWidth = text.offsetWidth + 24
			bubble.style.width = `${bubbleWidth}px`
			bubble.style.left = `clamp(${bubbleWidth / 2}px, ${x + width / 2}px, calc(100% - ${bubbleWidth / 2}px))`
			const gap = 3
			const bubbleHeight = bubble.offsetHeight
			const top = window.innerHeight - bounds.bottom < bubbleHeight + gap
				? bounds.top - bubbleHeight - gap
				: bounds.bottom + gap
			bubble.style.top = `${top - originY}px`
		})
	}

	useEffect(() => {
		const bar = actions.current
		if (!bar) return
		const point = (event: Event) => {
			if (!(event.target instanceof Element) || bar.closest('[data-uv-moving="true"]')) return
			const button = event.target.closest('button')
			updateHover(button && bar.contains(button) ? button : null)
		}
		const leave = () => updateHover(null)
		const dismissTip = () => { if (tooltip.current) tooltip.current.dataset.open = 'false' }
		const blur = (event: FocusEvent) => {
			if (!(event.relatedTarget instanceof Node) || !bar.contains(event.relatedTarget)) leave()
		}
		bar.addEventListener('pointerover', point)
		bar.addEventListener('pointerleave', leave)
		bar.addEventListener('click', dismissTip)
		bar.addEventListener('focusin', point)
		bar.addEventListener('focusout', blur)
		return () => {
			bar.removeEventListener('pointerover', point)
			bar.removeEventListener('pointerleave', leave)
			bar.removeEventListener('click', dismissTip)
			bar.removeEventListener('focusin', point)
			bar.removeEventListener('focusout', blur)
		}
	}, [])

	useEffect(() => {
		const media = actions.current?.querySelector<HTMLElement>('.editor-toolbar-media')
		if (media) media.inert = uvOpen
		hoveredButton.current = null
		if (hoverFrame.current !== null) {
			cancelAnimationFrame(hoverFrame.current)
			hoverFrame.current = null
		}
		if (hoverPlate.current) hoverPlate.current.dataset.open = 'false'
		if (tooltip.current) tooltip.current.dataset.open = 'false'
	}, [uvOpen])

	const reactBridge = useReactBridgeContext()


	const controller = editor?.controller
	const historyState = reactBridge?.getHistoryState() ?? defaultHistoryState
	const widgetsVisible = reactBridge?.state.widgetsVisible ?? false
	const hasSelection = fullBody ? bodyTattooState.selected || bodyTattooState.draft !== null : reactBridge?.state.selectedPlacedMeshId != null
	const bodyFitting = bodyTattooState.draft === 'fit'
	const bodyApplyLabel = t(bodyTattooState.canApply ? 'Apply' : "Can't wrap here")

	const handleUndo = () => {
		controller?.historyController.undo()
	}

	const handleRedo = () => {
		controller?.historyController.redo()
	}

	const handleWidgetsVisibleChange = (pressed: boolean) => {
		reactBridge?.setWidgetsVisible(pressed)
	}

	return (
		<div className="editor-floating-toolbar pointer-events-none absolute inset-x-0 top-0 z-[25] flex flex-wrap items-start justify-between gap-2 p-2 [&>div]:pointer-events-auto">
			<TooltipProvider>
				<div className="editor-context-actions flex min-w-0 max-w-full items-center gap-1">
					<div className="editor-back-action shrink-0">
						<TooltipProvider>
							<Tooltip>
								<TooltipTrigger asChild>
									<Button type="button" variant="ghost" size="icon" className="editor-glass-surface disabled:pointer-events-auto" disabled
										aria-label={t('Back to editing design')}>
										<ArrowLeft aria-hidden="true" />
									</Button>
								</TooltipTrigger>
								<TooltipContent>
									<p>{t('Back to editing design')}</p>
								</TooltipContent>
							</Tooltip>
						</TooltipProvider>
					</div>
					{fullBody ? reactBridge && (bodyTattooState.selected || bodyTattooState.busy) && (
						<div data-id="selection-context-menu" className="editor-selection-actions editor-glass-surface flex shrink-0 items-center gap-1 rounded-full border p-1">
							{bodyTattooState.selected && (!bodyTattooState.draft || bodyFitting) && <GlassTooltip label={t('Fine tune mesh')}>
								<Button variant={bodyFitting ? 'secondary' : 'ghost'} size="icon" aria-label={t('Fine tune mesh')}
									aria-pressed={bodyFitting} onClick={reactBridge.editor.toggleBodyTattooFitting}>
									<Grid2X2 aria-hidden="true" />
								</Button>
							</GlassTooltip>}
							{(bodyTattooState.selected || bodyTattooState.draft) && <GlassTooltip label={t('Delete')}>
								<Button variant="ghost" size="icon" aria-label={t('Delete')} onClick={() => setDeleteBodyConfirmOpen(true)}>
									<Trash2 aria-hidden="true" />
								</Button>
							</GlassTooltip>}
							{bodyTattooState.selected && !bodyTattooState.draft && <GlassTooltip label={t('Pick up')}>
								<Button variant="ghost" size="icon" aria-label={t('Pick up')} onClick={reactBridge.editor.pickUpBodyTattoo}>
									<ArrowUpFromLine aria-hidden="true" />
								</Button>
							</GlassTooltip>}
							{bodyTattooState.draft && <GlassTooltip label={bodyApplyLabel}>
								<Button variant="ghost" size="icon" aria-label={bodyApplyLabel}
									disabled={!bodyTattooState.canApply} onClick={reactBridge.editor.confirmBodyTattoo}>
									<ArrowDownToLine aria-hidden="true" />
								</Button>
							</GlassTooltip>}
							{bodyTattooState.busy && <GlassTooltip label={t('Cancel placement')}>
								<Button variant="ghost" size="icon" aria-label={t('Cancel placement')} onClick={reactBridge.editor.cancelBodyTattoo}>
									<X aria-hidden="true" />
								</Button>
							</GlassTooltip>}
							<ConfirmModal isOpen={deleteBodyConfirmOpen && Boolean(bodyTattooState.selected || bodyTattooState.draft)}
								title={t('Delete piece?')} description={t('This removes the selected piece from the canvas.')}
								confirmText={t('Delete')} cancelText={t('Cancel')} confirmVariant="danger"
								onCancel={() => setDeleteBodyConfirmOpen(false)}
								onConfirm={() => {
									setDeleteBodyConfirmOpen(false)
									if (bodyTattooState.selected) reactBridge.editor.deleteBodyTattoo?.()
									else reactBridge.editor.cancelBodyTattoo?.()
								}} />
						</div>
					) : <StampToolBar />}
				</div>

				<div className={`editor-global-actions relative ml-auto flex max-w-full flex-wrap items-center justify-end gap-1`} ref={actions}>
						
							<Button
								type="button"
								onClick={handleUndo}
								disabled={!historyState.canUndo}
								size="icon"
								variant="ghost"
								aria-label={t('Undo')}
							>
								<Undo2 className="h-4 w-4" />
							</Button>
						

						
							<Button
								type="button"
								onClick={handleRedo}
								disabled={!historyState.canRedo}
								size="icon"
								variant="ghost"
								aria-label={t('Redo')}
							>
								<Redo2 className="h-4 w-4" />
							</Button>
						

						
							<Button size="icon" type="button" variant="ghost" disabled={!projectReady}
								aria-label={t('Save project')} onClick={saveProject}>
								<Save className="h-4 w-4" />
							</Button>
						
					
							<Button size="icon" type="button" variant="ghost" disabled={!projectReady}
								aria-label={t('Open project')} onClick={() => projectInput.current?.click()}>
								<FolderOpen className="h-4 w-4" />
							</Button>
						
					<input ref={projectInput} type="file" accept=".json,application/json" className="hidden"
						onChange={(event) => {
							const file = event.currentTarget.files?.[0]
							event.currentTarget.value = ''
							if (file) void openProject(file, () => window.confirm(t('Replace the current project and local draft?')))
						}} />
					<ViewSettings />
					<Toggle size="icon" pressed={autoRotate} onPressedChange={onAutoRotateChange}
						aria-label={t('Automatic model rotation')}>
						<Rotate3d aria-hidden="true" />
					</Toggle>
						
							<Toggle size="icon" aria-label={t('2D sleeve map')} pressed={uvRequested}
								aria-busy={uvRequested && !uvOpen}
								disabled={!projectReady} onPressedChange={onToggleUv}>
								<MapIcon aria-hidden="true" />
							</Toggle>
						
					
							<Button type="button" size="icon" variant="ghost" aria-label={t('Move camera to stored position')}
								disabled={!reactBridge?.editor.controller.project.storedCameraView}
								onClick={(event) => {
									reactBridge?.restoreCameraView()
									if (event.detail > 0) editor?.getDomElement().focus({ preventScroll: true })
								}}>
								<RotateCcw aria-hidden="true" />
							</Button>
						

					
							<Toggle
								pressed={widgetsVisible}
								onPressedChange={handleWidgetsVisibleChange}
								disabled={hasSelection}
								aria-label={t('Display widgets')}
							>
								{widgetsVisible ? <Circle className="h-4 w-4" /> : <CircleOff className="h-4 w-4" />}
							</Toggle>
						
					<div ref={mediaSelectorRef} aria-hidden={uvOpen} className="editor-toolbar-media relative z-[1] shrink-0" />
					<span ref={hoverPlate} className="editor-toolbar-hover" aria-hidden="true" />
					<div ref={tooltip} className="editor-toolbar-tip editor-tooltip-surface" aria-hidden="true">
						<span ref={tipText} />
					</div>
				</div>
			</TooltipProvider>
		</div>
	)
}

export default EditorToolbar
