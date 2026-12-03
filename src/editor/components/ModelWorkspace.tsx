import type { ProjectModel } from '@/editor/main/Project'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import type { ReactBridge } from '@/editor/main/ReactBridge'
import type { ProjectImage } from '@/editor/main/ProjectFile'
import { bodyViews, createBodyStudy, type BodyView, type BodyVariant, type BodyTattooState } from '@/editor/services/BodyStudy'
import type { Mesh } from 'three'
import { ChevronDown, Ruler, Settings2, Scaling } from 'lucide-react'
import { ArmMeasurementsSettings } from './ArmMeasurementsSettings'
import { ModelSelect } from './ModelSelect'
import { BodyMeasurementsSettings } from './BodyMeasurementsSettings'
import { createPortal } from 'react-dom'

const emptyMeasurements = () => null
const noMeasurementUpdates = () => () => {}

export function ModelWorkspace({ model, onModelChange, bridge, images, onSkinReady, onHintChange, tattooState, onTattooState, switchLocked, projectReady, settingsHost, settingsOpen, toggleSettings }: {
	model: ProjectModel
	onModelChange: (model: ProjectModel) => void
	bridge: ReactBridge | null
	images: ProjectImage[]
	onSkinReady: (skin: Mesh | null) => void
	onHintChange: (hint: string | null) => void
	tattooState: BodyTattooState
	onTattooState: (state: BodyTattooState) => void
	switchLocked: boolean
	projectReady: boolean
	settingsHost: HTMLDivElement | null
	settingsOpen: boolean
	toggleSettings: () => void
}) {
	const { t, language } = useEditorLanguage()
	const { variant, armSide = 'left' } = model
	const fullBody = model.mode === 'body'
	const [variantHover, setVariantHover] = useState<{ target: BodyVariant; open: boolean }>({ target: 'male', open: false })
	const [sizingOpen, setSizingOpen] = useState(false)
	const settingsButton = useRef<HTMLButtonElement>(null)
	const scene = useRef<ReturnType<typeof createBodyStudy>>()
	const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
	const [hairVisible, setHairVisible] = useState(true)
	
	const [view, setView] = useState<BodyView>('Overview')
	const [design, setDesign] = useState('')
	const [imageError, setImageError] = useState(false)
	const project = bridge?.editor.controller.project
	useSyncExternalStore(project?.subscribeBodyMeasurements ?? noMeasurementUpdates, project?.getBodyMeasurements ?? emptyMeasurements)
	const currentScene = status === 'ready' ? scene.current : undefined
	const bodyProfile = currentScene?.measurementProfile()
	const currentMeasurements = currentScene?.currentMeasurements()
	useLayoutEffect(() => {
		if (!bridge) return
		try {
			scene.current = createBodyStudy(bridge.editor, skin => { onSkinReady(skin); setStatus('ready') }, () => setStatus('error'), onTattooState)
		} catch { setStatus('error') }
		return () => { scene.current?.dispose(); scene.current = undefined }
	}, [bridge, onSkinReady, onTattooState])
	useEffect(() => { scene.current?.setActive(fullBody) }, [bridge, fullBody])
	useEffect(() => {
		if (!settingsOpen && tattooState.measurement) scene.current?.toggleMeasurement(false)
	}, [settingsOpen, tattooState.measurement])
	useLayoutEffect(() => {
		if (!bridge) return
		setStatus('loading')
		setDesign('')
		setImageError(false)
		onSkinReady(null)
		void scene.current?.loadVariant(variant)
	}, [bridge, variant, onSkinReady])
	useEffect(() => {
		if (status === 'ready') scene.current?.show(view)
	}, [view, status])
	useEffect(() => {
		if (status === 'ready') scene.current?.setHairVisible(hairVisible)
	}, [hairVisible, status])
	const selectSketch = (id: string) => {
		setDesign(id)
		setImageError(false)
		scene.current?.sketch(images.find(image => image.id === id))
			.catch(() => setImageError(true))
	}
	const closeVariantHover = () => setVariantHover(current => ({ ...current, open: false }))
	useEffect(() => {
		if (!tattooState.busy) setDesign('')
	}, [tattooState.busy])
	useEffect(() => {
		onHintChange(status === 'loading' ? 'Loading body model'
			: status === 'error' ? 'Could not load the body model'
			: imageError ? 'Could not open the sketch'
			: tattooState.draft ? (tattooState.canApply ? 'Apply to confirm tattoo placement' : "Can't wrap here")
			: tattooState.aiming ? 'Click the skin to place the sketch'
			: tattooState.selected ? null
			: tattooState.hasTattoos ? 'Click the blue circle to select a placed design'
			: 'Click a design or project image, select a region, then click on the mesh to place it')
	}, [status, imageError, tattooState, onHintChange])
	return <>
		<div className="model-mode-position absolute left-1/2 top-2 z-[45] -translate-x-1/2" data-body={fullBody}>
			<div role="group" aria-label={t('Model')} className="editor-glass-surface flex items-center gap-1 rounded-full p-1 text-neutral-100">
				<div className="model-mode-options relative grid grid-cols-2">
					<span className="model-mode-highlight" style={{ transform: !fullBody ? 'translateX(100%)' : undefined }} />
					{[true, false].map(body => <Button key={String(body)} variant="ghost" aria-pressed={fullBody === body} disabled={switchLocked}
						className="relative rounded-full px-3" onClick={() => onModelChange({ ...model, mode: body ? 'body' : 'arm' })}>
						{t(body ? 'Full body' : 'Reference arm')}
					</Button>)}
				</div>
				{fullBody ? <div role="group" aria-label={t('Body variant')} className="relative flex gap-0.5 border-l border-white/10 pl-1"
					onPointerLeave={closeVariantHover}
					onBlur={event => {
						if (!event.currentTarget.contains(event.relatedTarget)) closeVariantHover()
					}}>
					<span className="editor-toolbar-hover model-variant-hover" aria-hidden="true"
						data-target={variantHover.target} data-open={variantHover.open && !switchLocked} />
					{(['male', 'female'] as const).map(option => (
						<Button key={option} variant="ghost" size="sm" disabled={switchLocked}
							className="relative size-7 rounded-full px-0 text-xs hover:bg-transparent aria-pressed:bg-white/15"
							aria-label={t(option === 'male' ? 'Male body' : 'Female body')}
							aria-pressed={fullBody && variant === option}
							onPointerEnter={event => {
								if (event.pointerType !== 'touch') setVariantHover({ target: option, open: true })
							}}
							onFocus={event => {
								if (event.currentTarget.matches(':focus-visible')) setVariantHover({ target: option, open: true })
							}}
							onClick={() => onModelChange({ ...model, mode: 'body', variant: option })}>
							{t(option === 'male' ? 'Male short' : 'Female short')}
						</Button>
					))}
				</div> : <div role="group" aria-label={t('Arm side')} className="flex gap-0.5 border-l border-white/10 pl-1">
					{(['left', 'right'] as const).map(side => (
						<Button key={side} variant="ghost" size="sm" disabled={switchLocked}
							className="size-7 rounded-full px-0 text-xs aria-pressed:bg-white/15"
							aria-label={t(side === 'left' ? 'Left arm' : 'Right arm')}
							aria-pressed={armSide === side} onClick={() => onModelChange({ ...model, armSide: side })}>
							{t(side === 'left' ? 'Left short' : 'Right short')}
						</Button>
					))}
				</div>}
				<Button ref={settingsButton} type="button" variant="ghost" size="icon" aria-label={t('Model settings')}
					aria-expanded={settingsOpen} aria-controls="editor-model-panel"
					className="aria-expanded:bg-white/15" onClick={toggleSettings}>
					<Settings2 aria-hidden="true" />
				</Button>
			</div>
		</div>
		{settingsHost && createPortal(<div className="editor-model-settings grid gap-3" onKeyDown={event => {
			if (event.key === 'Escape' && settingsOpen && !event.defaultPrevented &&
			!(event.target instanceof Element && event.target.closest('[role=listbox]'))) {
				event.preventDefault()
				event.stopPropagation()
				toggleSettings()
				settingsButton.current?.focus()
			}
		}}>
			{fullBody ? <>
				<ModelSelect label={t('View area')} value={view} disabled={status !== 'ready'}
					options={bodyViews.map(area => ({ value: area, label: t(area) }))} onChange={setView} />
				<ModelSelect label={t('Test sketch')} value={design} disabled={status !== 'ready' || tattooState.busy}
					options={[{ value: '', label: t('No sketch selected') }, ...images.map(image => ({
						value: image.id, label: image.id.replace(/-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, ''),
					}))]} onChange={selectSketch} />
				{currentScene && <div role="group" aria-label={t('Model tools')} className="editor-glass-surface editor-model-toolbar grid grid-flow-col auto-cols-fr gap-1 rounded-full border p-1">
					<Button type="button" variant="ghost" className="editor-model-tool h-auto min-h-8 min-w-0 gap-1.5 whitespace-normal rounded-full px-2 py-1 text-xs leading-tight"
						disabled={!tattooState.measurement && switchLocked}
						aria-pressed={Boolean(tattooState.measurement)}
						onClick={() => currentScene.toggleMeasurement(!tattooState.measurement)}>
						<Ruler aria-hidden="true" />{t(tattooState.measurement ? 'Finish surface measurement' : 'Measure along the surface')}
					</Button>
					{bodyProfile && currentMeasurements && <Button type="button" variant="ghost"
						className="editor-model-tool h-auto min-h-8 min-w-0 gap-1.5 whitespace-normal rounded-full px-2 py-1 text-xs leading-tight"
						aria-expanded={sizingOpen} aria-controls="body-measurements-settings" onClick={() => setSizingOpen(!sizingOpen)}>
						<Scaling aria-hidden="true" />{t('Body measurements')}
						<ChevronDown aria-hidden="true" className={sizingOpen ? 'rotate-180' : undefined} />
					</Button>}
				</div>}
				{tattooState.measurement && <output className="block px-2 text-xs text-neutral-300">
					{tattooState.measurement.cm !== undefined
						? `${tattooState.measurement.cm.toLocaleString(language, { maximumFractionDigits: 1 })} ${t('cm')} · ${t('Click to start a new measurement')}`
						: t(tattooState.measurement.stage === 1 ? 'Click the first point on the skin'
							: tattooState.measurement.stage === 2 ? 'Click the second point on the skin' : 'No surface path found. Click to try again.')}
				</output>}
				{variant === 'female' && <label className="flex min-h-9 items-center justify-between gap-2 border-t border-white/10 text-sm">
					{t('Scalp hair')}
					<Switch className="editor-uv-switch" checked={hairVisible} onCheckedChange={setHairVisible}
						aria-label={t('Scalp hair')} />
				</label>}
				{currentScene && bodyProfile && currentMeasurements && sizingOpen && <div id="body-measurements-settings" className="border-t border-white/10 pt-2">
					<BodyMeasurementsSettings key={variant} profile={bodyProfile} current={currentMeasurements}
						active={settingsOpen} blocked={switchLocked || !projectReady} hasTattoos={tattooState.hasTattoos}
						preview={currentScene.previewSize} save={currentScene.saveSize} />
				</div>}
			</> : bridge && <ArmMeasurementsSettings key={armSide} bridge={bridge} active={settingsOpen} />}
		</div>, settingsHost)}
	</>
}
