import { createBodyUvMaps, emptyBodyUvLayers } from '@/editor/services/BodyUvMaps'
'use client'
import { Button } from '@/components/ui/button'
import { notificationText, useEditorLanguage } from '@/editor/EditorLanguage'
import { CircleAlert, Check, X } from 'lucide-react'
import { Loader } from '@/components/ui/loader'
import { AppliedPiecesStack } from '@/editor/components/AppliedPiecesStack'
import { EditorBlockingOverlay } from '@/editor/components/EditorBlockingOverlay'
import type { Mesh } from 'three'
import { BodyUvPanel } from './BodyUvPanel'
import { ViewportShortcuts } from './ViewportShortcuts'
import { ModelWorkspace } from './ModelWorkspace'
import { EditorPanel, type EditorPanelTab } from '@/editor/components/EditorPanel'
import EditorToolbar from '@/editor/components/EditorToolbar'
import { DEFAULT_PROJECT_MODEL } from '@/editor/main/Project'
import { observeSceneFrame } from '@/editor/main/SceneFrame'
import { InstructionOverlay } from '@/editor/components/InstructionOverlay'
import { RegionSelectionModal } from '@/editor/components/RegionSelectionModal'
import { SleeveUvPanel } from '@/editor/components/SleeveUvPanel'
import { useContainer } from '@/editor/hooks/useContainer'
import { useEditorLoader } from '@/editor/hooks/useEditorLoader'
import { useProjectPersistence } from '@/editor/hooks/useProjectPersistence'
import { ReactBridgeContext, useReactBridge } from '@/editor/hooks/useReactBridge'
import { PreviewMeshRegistrar } from '@/editor/main/PreviewMeshRegistrar'
import { EditorToolId } from '@/editor/main/tools/EditorTool'
import type { BodyTattooState } from '@/editor/services/BodyStudy'
import { registerPreviewMeshInstances } from '@/editor/main/registerPreviewMeshInstances'
import { registerEditorServices } from '@/editor/services/registerEditorServices'
import { Container } from '@/lib/di/container'
import { cn } from '@/lib/utils'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'

const emptyModelSubscription = () => () => {}
const defaultProjectModel = () => DEFAULT_PROJECT_MODEL

interface EditorProps {
	projectId: string
}

export function Editor({ projectId }: EditorProps) {
	const container: Container = useContainer()

	registerEditorServices(container)

	registerPreviewMeshInstances(container.resolve<PreviewMeshRegistrar>('PreviewMeshRegistrar'))

	const mountRef = useRef<HTMLDivElement>(null)
	const [mediaSelectorHost, setMediaSelectorHost] = useState<HTMLDivElement | null>(null)
	const [modelSettingsHost, setModelSettingsHost] = useState<HTMLDivElement | null>(null)
	const [sidePanel, setSidePanel] = useState<{
		tab: EditorPanelTab; lastVisible: Exclude<EditorPanelTab, 'hidden'>; fromHeight: number | null
	}>({ tab: 'hidden', lastVisible: 'media', fromHeight: null })
	const [uvOpen, setUvOpen] = useState(false)
	const [uvMounted, setUvMounted] = useState(false)
	const [uvReady, setUvReady] = useState(false)
	const [uvVisible, setUvVisible] = useState(false)
	const workspace = useRef<HTMLElement>(null)
	const changeSidePanel = (tab: EditorPanelTab) => {
		if (tab === sidePanel.tab) return
		const fromHeight = tab !== 'hidden' && sidePanel.tab !== 'hidden'
			? workspace.current?.querySelector('.editor-media-reveal')?.getBoundingClientRect().height ?? null
			: null
		setSidePanel({ tab, lastVisible: tab === 'hidden' ? sidePanel.lastVisible : tab, fromHeight })
	}
	const showUv = uvOpen && uvReady

	useLayoutEffect(() => {
		const element = workspace.current
		if (!element) return
		const from = Number(getComputedStyle(element).getPropertyValue('--editor-uv-progress'))
		const to = showUv ? 1 : 0
		const finish = () => {
			delete element.dataset.uvMoving
			element.style.removeProperty('--editor-uv-progress')
			if (!showUv) {
				setUvMounted(false)
				setUvReady(false)
			}
		}
		if (from === to && showUv === (element.dataset.uvOpen === 'true')) return
		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
			setUvVisible(showUv)
			finish()
			return
		}

		element.style.setProperty('--editor-uv-progress', String(from))
		element.dataset.uvMoving = 'true'
		setUvVisible(showUv)
		let elapsed = 0
		let previous: number | undefined
		const duration = 560 * Math.abs(to - from)
		let frame = requestAnimationFrame(function step(now) {
			if (previous !== undefined) elapsed += Math.min(now - previous, 40)
			previous = now
			const time = duration ? Math.min(elapsed / duration, 1) : 1
			element.style.setProperty('--editor-uv-progress', String(from + (to - from) * time))
			if (time < 1) frame = requestAnimationFrame(step)
			else finish()
		})
		return () => cancelAnimationFrame(frame)
	}, [showUv])

	useEffect(() => {
		if (uvOpen || uvVisible || !uvMounted) return
		const delay = !uvReady || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 650
		const timer = window.setTimeout(() => {
			const element = workspace.current
			if (element && Number(getComputedStyle(element).getPropertyValue("--editor-uv-progress")) > 0) return
			setUvMounted(false)
			setUvReady(false)
		}, delay)
		return () => window.clearTimeout(timer)
	}, [uvOpen, uvMounted, uvReady, uvVisible])

	const toggleUv = () => {
		if (!uvOpen) setUvMounted(true)
		setUvOpen(!uvOpen)
	}

	const editorStore = useEditorLoader(projectId, mountRef)

	const reactBridge = useReactBridge()
	const [bodyTattooState, setBodyTattooState] = useState<BodyTattooState>({ aiming: false, busy: false, selected: false, draft: null, canApply: false, hasTattoos: false, layers: [], selectedLayerId: null, uvLayers: emptyBodyUvLayers })
	const [bodyHint, setBodyHint] = useState<string | null>(null)
	const [bodySkin, setBodySkin] = useState<Mesh | null>(null)
	useEffect(() => {
		if (!bodySkin) return
		const timer = window.setTimeout(() => {
			void createBodyUvMaps(bodySkin, bodyTattooState.uvLayers).catch(() => {
				// A subsequent request can retry preparation.
			})
		}, 120)
		return () => window.clearTimeout(timer)
	}, [bodySkin, bodyTattooState.uvLayers])
	const currentProject = reactBridge?.editor.controller.project
	const model = useSyncExternalStore(currentProject?.subscribeModel ?? emptyModelSubscription, currentProject?.getModel ?? defaultProjectModel)
	const fullBody = model.mode === 'body'
	const [autoRotate, setAutoRotate] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
	useLayoutEffect(() => {
		if (reactBridge) reactBridge.editor.automaticRotation = autoRotate
	}, [autoRotate, reactBridge])
	useLayoutEffect(() => {
		if (!reactBridge) return
		reactBridge.editor.bodyStudyOpen = fullBody
		return () => { reactBridge.editor.bodyStudyOpen = false }
	}, [fullBody, reactBridge])
	useLayoutEffect(() => {
		if (reactBridge && workspace.current) return observeSceneFrame(reactBridge.editor, workspace.current)
	}, [reactBridge])
	const project = useProjectPersistence(reactBridge, projectId)
	const { t } = useEditorLanguage()
	const ui = reactBridge?.state
	const armController = reactBridge?.editor.controller
	const modelSwitchLocked = Boolean(!project.ready || project.busy || ui?.blocking || ui?.placementPreparing || ui?.regionEditorTarget
		|| ui?.sketchEditorTarget || ui?.discardConfirmVisible
		|| (fullBody ? bodyTattooState.busy : (ui && ui.tool !== EditorToolId.Select)
			|| armController?.hasPendingPlacementPreview() || armController?.getSelectTool().isFitting()))
	const [sceneNotice, setSceneNotice] = useState<{ message: string; error?: boolean } | null>(null)
	useEffect(() => {
		if (project.status === 'Local draft restored.') setSceneNotice({ message: 'Local draft restored.' })
	}, [project.status])
	useEffect(() => {
		if (project.fileNotice) setSceneNotice(project.fileNotice)
	}, [project.fileNotice])

	useEffect(() => {
		if (!sceneNotice) return
		const timer = window.setTimeout(() => setSceneNotice(null), 4000)
		return () => window.clearTimeout(timer)
	}, [sceneNotice])

	if (editorStore.loadingError) {
		return (
			<div className="flex h-full items-center justify-center bg-surface">
				<div className="text-center">
					<div className="text-red-400 mb-4">{editorStore.loadingError}</div>
				</div>
			</div>
		)
	}

	return (
		<ReactBridgeContext.Provider value={reactBridge}>
			<main ref={workspace} data-uv-open={uvVisible} className="editor-workspace fixed inset-0 isolate flex flex-col overflow-clip bg-surface">
				{(editorStore.loading || !project.ready || project.busy) && (
					<div className="absolute inset-0 z-[100] flex items-center justify-center bg-surface/80 backdrop-blur-md">
						<Loader />
					</div>
				)}

				<div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
					{editorStore.editor && <AppliedPiecesStack bodyState={fullBody ? bodyTattooState : undefined} />}
					<div className="relative flex min-h-0 min-w-0 flex-1">
						<div ref={mountRef} id="editor-container"
							className={cn('relative min-h-0 min-w-0 flex-1 overflow-hidden bg-neutral-950')}>
							{editorStore.editor && <EditorToolbar
								projectReady={project.ready && !project.busy}
								autoRotate={autoRotate}
								onAutoRotateChange={setAutoRotate}
								saveProject={project.downloadProject}
								openProject={project.openProject}
								uvOpen={uvVisible}
								uvRequested={uvOpen}
								fullBody={fullBody}
								bodyTattooState={bodyTattooState}
								onToggleUv={toggleUv}
								mediaSelectorRef={setMediaSelectorHost}
							/>}
							{editorStore.editor && (
								<div className="editor-scene-notices pointer-events-none absolute inset-x-0 bottom-3 z-50 flex flex-col items-center gap-2 px-3 sm:bottom-5">
									{sceneNotice && (
										<div className="editor-scene-notice editor-glass-surface pointer-events-auto flex items-center gap-2 pl-3 pr-1">
											{sceneNotice.error ? <CircleAlert size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
											<p role={sceneNotice.error ? "alert" : "status"}>{notificationText(t(sceneNotice.message))}</p>
											<Button variant="ghost" size="icon" className="editor-glass-surface size-7" aria-label={t('Close')}
												onClick={() => setSceneNotice(null)}><X aria-hidden="true" /></Button>
										</div>
									)}
									<InstructionOverlay override={fullBody ? (ui?.widgetsVisible ? bodyHint : null) : undefined} />
								</div>
							)}
							{editorStore.editor && <EditorBlockingOverlay />}
							{editorStore.editor && project.ready && <ViewportShortcuts fullBody={fullBody} />}
						</div>
						<div data-id="uv-panel-transition" ref={(node) => { if (node) node.inert = !uvVisible }} aria-hidden={!uvVisible}
							className={cn(
								'editor-uv-panel-motion pointer-events-none absolute inset-0 z-30 xl:left-auto xl:w-[var(--editor-uv-width)]',
								uvVisible && 'editor-uv-panel-open'
							)}>
							<div className="h-full w-full p-2 xl:w-[var(--editor-uv-width)]">
								{editorStore.editor && uvMounted && (fullBody ? <BodyUvPanel skin={bodySkin} layers={bodyTattooState.uvLayers} selectedLayerId={bodyTattooState.selectedLayerId} onSelectLayer={id => reactBridge?.editor.bodyLayers?.select(id, true)} modelFailed={bodyHint === 'Could not load the body model'} onReady={setUvReady} onClose={() => setUvOpen(false)} /> : <SleeveUvPanel key={model.armSide ?? 'left'} editor={editorStore.editor} onReady={setUvReady} onClose={() => setUvOpen(false)} />)}
							</div>
						</div>
					</div>
					<div data-id="media-panel-transition" ref={(node) => { if (node) node.inert = uvVisible }} aria-hidden={uvVisible}
						className="editor-media-panel-motion grid w-full shrink-0 overflow-clip md:absolute md:bottom-0 md:right-0 md:top-[53px] md:z-20 md:w-[clamp(19rem,28vw,22rem)]">
						<div className="min-h-0 p-2 md:h-full md:w-[clamp(19rem,28vw,22rem)]">
							<EditorPanel fullBody={fullBody} bodySkin={bodySkin} bodyUvLayers={bodyTattooState.uvLayers} variants={project.variants} hasWorkingCopy={project.hasWorkingCopy} onSaveVariant={project.saveVariant} onOpenVariant={project.openVariant} onDeleteVariant={project.deleteVariant}
								activeTab={sidePanel.tab} lastVisibleTab={sidePanel.lastVisible} fromHeight={sidePanel.fromHeight}
								onTabChange={changeSidePanel} modelSettingsRef={setModelSettingsHost}
								selectorHost={mediaSelectorHost} projectImages={project.images} updateImages={project.updateImages} projectStatus={project.status === 'Local draft restored.' || project.status === 'Draft saved locally.' || project.status === 'Saving draft…' ? null : project.status}
								bodyPlacementBusy={bodyTattooState.busy}
								onCameraSaved={() => setSceneNotice({ message: "Camera view saved" })}
								clearDraft={project.ready && !project.busy ? project.clearDraft : undefined} />
						</div>
					</div>
				</div>

				<ModelWorkspace tattooState={bodyTattooState} onTattooState={setBodyTattooState} switchLocked={modelSwitchLocked} projectReady={project.ready}
					settingsHost={modelSettingsHost} settingsOpen={sidePanel.tab === 'model' && !uvOpen && !uvVisible}
					toggleSettings={() => {
						if (sidePanel.tab === 'model' && !uvOpen && !uvVisible) changeSidePanel('hidden')
						else {
							setUvOpen(false)
							changeSidePanel('model')
						}
					}}
					onHintChange={setBodyHint} onSkinReady={setBodySkin} model={model} onModelChange={next => {
						armController?.setArmSide(next.armSide ?? 'left')
						currentProject?.setModel(next)
					}} bridge={reactBridge} images={project.images} />
				{editorStore.editor && <RegionSelectionModal images={project.images} onSaveCutout={(id, cutoutUrl, cutoutSourceUrl) => {
					project.updateImages((images) => images.map((image) => image.id === id ? { ...image, cutoutUrl, cutoutSourceUrl } : image))
				}} />}
			</main>
		</ReactBridgeContext.Provider>
	)
}
