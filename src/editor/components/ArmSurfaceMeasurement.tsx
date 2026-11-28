import { useEffect, useState } from 'react'
import { Ruler } from 'lucide-react'
import { BufferGeometry, Group, Line, LineBasicMaterial, Points, PointsMaterial, Raycaster, Vector2, type Intersection, type Vector3 } from 'three'
import { Button } from '@/components/ui/button'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import type { Editor } from '@/editor/main/Editor'
import { SurfaceDistance } from '@/editor/services/SurfaceDistance'

export function ArmSurfaceMeasurement({ editor, enabled }: { editor: Editor; enabled: boolean }) {
	const { t, language } = useEditorLanguage()
	const [active, setActive] = useState(false)
	const [result, setResult] = useState<{ step: 1 | 2 | 3; cm?: number }>({ step: 1 })

	useEffect(() => { if (!enabled) setActive(false) }, [enabled])
	useEffect(() => {
		if (!active || !enabled) return
		setResult({ step: 1 })
		editor.armSurfaceMeasurementActive = true
		const host = editor.getDomElement()
		const cursor = host.style.cursor
		host.style.cursor = 'crosshair'
		const skin = editor.previewMesh.mesh
		const ray = new Raycaster()
		const guide = new Group()
		const endpoints = new Points(new BufferGeometry(), new PointsMaterial({ color: 0x60b6ff, size: 8, sizeAttenuation: false, depthTest: false }))
		const line = new Line(new BufferGeometry(), new LineBasicMaterial({ color: 0x60b6ff, depthTest: false }))
		endpoints.renderOrder = line.renderOrder = 1200
		guide.add(line, endpoints)
		editor.overlayScene.add(guide)
		let down: { x: number; y: number } | undefined
		let first: Intersection | undefined
		let graph: SurfaceDistance | undefined
		const draw = (path: Vector3[], markers: Vector3[]) => {
			line.geometry.dispose()
			endpoints.geometry.dispose()
			line.geometry = new BufferGeometry().setFromPoints(path)
			endpoints.geometry = new BufferGeometry().setFromPoints(markers)
		}
		const start = (event: PointerEvent) => {
			down = event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey && !editor.keyboardHandler.spacePanActive
				? { x: event.clientX, y: event.clientY } : undefined
		}
		const finish = (event: PointerEvent) => {
			const origin = down
			down = undefined
			if (!origin || event.button !== 0 || Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 4) return
			const bounds = host.getBoundingClientRect()
			editor.updateCameraMatrix()
			skin.updateWorldMatrix(true, false)
			ray.setFromCamera(new Vector2(2 * (event.clientX - bounds.left) / bounds.width - 1, 1 - 2 * (event.clientY - bounds.top) / bounds.height), editor.camera)
			const hit = ray.intersectObject(skin, false)[0]
			if (!hit?.face) return
			if (!first) {
				first = hit
				draw([], [hit.point])
				setResult({ step: 2 })
			} else {
				graph ??= new SurfaceDistance(skin)
				const path = graph.between(first, hit)
				draw(path?.points ?? [], [first.point, hit.point])
				setResult({ step: 3, cm: path && path.distance * editor.controller.getArmCentimetersPerUnit() })
				first = undefined
			}
		}
		host.addEventListener('pointerdown', start, true)
		host.addEventListener('pointerup', finish, true)
		return () => {
			editor.armSurfaceMeasurementActive = false
			host.style.cursor = cursor
			editor.overlayScene.remove(guide)
			line.geometry.dispose()
			endpoints.geometry.dispose()
			line.material.dispose()
			endpoints.material.dispose()
			host.removeEventListener('pointerdown', start, true)
			host.removeEventListener('pointerup', finish, true)
		}
	}, [active, editor, enabled])

	return <div className="space-y-2">
		<div role="group" aria-label={t('Model tools')} className="editor-glass-surface editor-model-toolbar rounded-full border p-1">
		<Button type="button" variant="ghost" className="editor-model-tool min-h-8 w-full justify-start gap-2 rounded-full px-3 text-xs" disabled={!enabled}
			aria-pressed={active} onClick={() => setActive(!active)}>
			<Ruler size={16} aria-hidden="true" />{t(active ? 'Finish surface measurement' : 'Measure along the surface')}
		</Button>
		</div>
		{active && <output className="block px-2 text-xs text-neutral-300">{result.cm !== undefined
			? `${result.cm.toLocaleString(language, { maximumFractionDigits: 1 })} ${t('cm')} · ${t('Click to start a new measurement')}`
			: t(result.step === 1 ? 'Click the first point on the skin'
				: result.step === 2 ? 'Click the second point on the skin' : 'No surface path found. Click to try again.')}</output>}
	</div>
}
