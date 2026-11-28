import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RotateCcw, X } from 'lucide-react'
import { PerspectiveCamera, Vector3 } from 'three'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import type { Editor } from '@/editor/main/Editor'
import type { ProjectFile } from '@/editor/main/ProjectFile'
import { makeArmComparison, type VariantScene } from '@/editor/services/VariantScene'
import type { BodyVariant } from '@/editor/services/BodyMeasurements'

type Variant = { id: string; name: string; snapshot: ProjectFile }
const size = 540

export function VariantComparison({ editor, variants, model, onClose }: {
	editor: Editor
	variants: Variant[]
	model: BodyVariant | 'arm'
	onClose: () => void
}) {
	const { t } = useEditorLanguage()
	const [left, setLeft] = useState(variants[0].id)
	const [right, setRight] = useState(variants[1].id)
	const [angle, setAngle] = useState(0)
	const [scenes, setScenes] = useState<VariantScene[]>()
	const [failed, setFailed] = useState(false)
	const canvasA = useRef<HTMLCanvasElement>(null)
	const canvasB = useRef<HTMLCanvasElement>(null)
	const closeButton = useRef<HTMLButtonElement>(null)
	const drag = useRef<{ x: number; angle: number }>()

	useEffect(() => {
		closeButton.current?.focus()
	}, [])

	useEffect(() => {
		let current = true
		const created: VariantScene[] = []
		setScenes(undefined)
		setFailed(false)
		const load = async (id: string) => {
			const file = variants.find(variant => variant.id === id)?.snapshot
			if (!file) throw new Error('Project variant is unavailable')
			const shot = model === 'arm' ? await makeArmComparison(editor, file) : await editor.makeBodyComparison?.(file, model)
			if (!shot) throw new Error('Model is unavailable')
			if (current) created.push(shot)
			else shot.dispose()
			return shot
		}
		void Promise.all([load(left), load(right)]).then(
			value => { if (current) setScenes(value) },
			() => { if (current) setFailed(true) },
		)
		return () => { current = false; created.forEach(scene => scene.dispose()) }
	}, [editor, left, right, model, variants])

	useEffect(() => {
		if (!scenes) return
		const frame = requestAnimationFrame(() => {
			const source = editor.renderer.domElement
			const crop = Math.min(source.width, source.height)
			if (!crop || editor.renderer.getContext().isContextLost()) return
			const camera = new PerspectiveCamera(38, source.width / source.height, .008, 50)
			const bounds = scenes[0].bounds.clone().union(scenes[1].bounds)
			const target = bounds.getCenter(new Vector3())
			const distance = bounds.getSize(new Vector3()).length() * .55 / (Math.tan(camera.fov * Math.PI / 360) * Math.min(1, source.width / source.height))
			const offset = new Vector3(0, 0, distance).applyAxisAngle(new Vector3(0, 1, 0), angle * Math.PI / 180)
			try {
				scenes.forEach((scene, index) => {
					camera.position.copy(target).add(offset)
					camera.lookAt(target)
					editor.renderer.shadowMap.needsUpdate = true
					editor.renderBody(scene.group, camera)
					const canvas = index === 0 ? canvasA.current : canvasB.current
					canvas?.getContext('2d')?.drawImage(source, (source.width - crop) / 2, (source.height - crop) / 2, crop, crop, 0, 0, size, size)
				})
			} catch {
				setFailed(true)
			} finally {
				editor.renderer.shadowMap.needsUpdate = true
				editor.invalidateBodyStudy?.()
				if (editor.bodyStudyOpen) editor.bodyStudyFrame?.(0)
				else editor.render()
			}
		})
		return () => cancelAnimationFrame(frame)
	}, [editor, scenes, angle])

	return createPortal(
		<div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-3" onKeyDown={event => {
			if (event.key === 'Escape') { event.stopPropagation(); onClose() }
		}}>
			<section role="dialog" aria-modal="true" aria-label={t('Compare variants')}
				className="editor-glass-surface max-h-[94dvh] w-full max-w-4xl space-y-3 overflow-auto rounded-[var(--editor-surface-radius)] border border-white/15 p-3 text-neutral-100">
				<header className="flex items-center justify-between gap-2">
					<h2 className="px-2 text-sm font-semibold">{t('Compare variants')} · {t(model === 'arm' ? 'Reference arm' : model === 'male' ? 'Male body' : 'Female body')}</h2>
					<Button ref={closeButton} variant="ghost" size="icon" aria-label={t('Close')} onClick={onClose}><X /></Button>
				</header>
				<div className="grid grid-cols-2 gap-2">
					{([['A', left, setLeft, canvasA], ['B', right, setRight, canvasB]] as const).map(([side, id, set, canvas]) => <div key={side} className="min-w-0">
						<label className="flex items-center gap-2 px-1 pb-2 text-xs">
							{side}
							<select aria-label={`${t('Project variant')} ${side}`} className="min-w-0 flex-1 rounded-full border border-white/15 bg-neutral-900 px-2 py-1.5" value={id} onChange={event => set(event.target.value)}>
								{variants.map(variant => <option key={variant.id} value={variant.id}>{variant.name}</option>)}
							</select>
						</label>
						<canvas ref={canvas} width={size} height={size} aria-label={`${t('Project variant')} ${side}`}
							onPointerDown={event => {
								if (!scenes || event.button !== 0) return
								drag.current = { x: event.clientX, angle }
								event.currentTarget.setPointerCapture(event.pointerId)
							}}
							onPointerMove={event => {
								const start = drag.current
								if (!start) return
								const degrees = start.angle + (event.clientX - start.x) * .65
								setAngle(Math.round((((degrees + 180) % 360) + 360) % 360 - 180))
							}}
							onLostPointerCapture={() => { drag.current = undefined }}
							className={`block aspect-square w-full touch-none rounded-xl bg-black/20 ${scenes ? 'cursor-ew-resize' : ''} ${!scenes ? 'opacity-40' : ''}`} />
					</div>)}
				</div>
				{(failed || !scenes) && <p role="status" className="px-2 text-xs">{t(failed ? 'Could not compare variants.' : 'Preparing variant previews…')}</p>}
				<div className="flex items-center gap-3 px-2 pb-1">
					<span className="shrink-0 text-xs">{t('View rotation')}</span>
					<Slider className="flex-1" min={-180} max={180} value={[angle]} disabled={!scenes} thumbLabel={t('View rotation')} onValueChange={([value]) => setAngle(value)} />
					<output className="w-9 text-right text-xs tabular-nums">{angle}°</output>
					<Button size="icon" variant="ghost" aria-label={t('Reset view rotation')} onClick={() => setAngle(0)}><RotateCcw /></Button>
				</div>
			</section>
		</div>, document.body)
}
