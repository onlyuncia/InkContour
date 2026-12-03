import { ARM_POSE_FIELDS, NEUTRAL_ARM_POSE } from '@/editor/main/ArmPose'
import { Slider } from '@/components/ui/slider'
import { Button } from '@/components/ui/button'
import { notificationText, useEditorLanguage } from '@/editor/EditorLanguage'
import { ARM_MEASUREMENT_FIELDS, sameArmMeasurements, validArmMeasurements } from '@/editor/main/ArmMeasurements'
import type { ArmMeasurements } from '@/editor/main/ArmMeasurements'
import { EditorToolId } from '@/editor/main/tools/EditorTool'
import type { ReactBridge } from '@/editor/main/ReactBridge'
import { Ruler } from 'lucide-react'
import { ArmSurfaceMeasurement } from './ArmSurfaceMeasurement'
import { useEffect, useState } from 'react'

function toFields(measures: ArmMeasurements): Record<keyof ArmMeasurements, string> {
	return {
		length: String(measures.length),
		upperArm: String(measures.upperArm),
		forearm: String(measures.forearm),
		wrist: String(measures.wrist),
		palmWidth: String(measures.palmWidth),
		handLength: String(measures.handLength),
	}
}

export function ArmMeasurementsSettings({ bridge, active }: { bridge: ReactBridge; active: boolean }) {
	const { t } = useEditorLanguage()
	const controller = bridge.editor.controller
	const defaults = controller.getDefaultArmMeasurements()
	const current = controller.getArmMeasurements() ?? defaults
	const [pose, setPose] = useState(NEUTRAL_ARM_POSE)
	const [fields, setFields] = useState(() => toFields({ ...defaults, ...current }))
	useEffect(() => setFields(toFields({ ...defaults, ...current })), [current, defaults, active])
	useEffect(() => () => controller.previewArmMeasurements(null), [controller])

	const length = Number(fields.length), upperArm = Number(fields.upperArm)
	const forearm = Number(fields.forearm), wrist = Number(fields.wrist)
	const palmWidth = Number(fields.palmWidth), handLength = Number(fields.handLength)
	const entered = { length, upperArm, forearm, wrist, palmWidth, handLength }
	const blocked = !active || bridge.state.blocking || bridge.state.tool === EditorToolId.Placement
	const changed = !sameArmMeasurements(entered, current)
	const previewing = !blocked && changed && validArmMeasurements(entered)
	const hasPose = Object.values(pose).some(angle => angle !== 0)
	const missingBake = controller.project.placedMeshList.getAll().some(piece =>
		piece.visible && piece.opacity > 0 && (piece.kind !== 'drapedPatch' || !piece.bakedTarget || piece.bakeDirty))
	const posing = hasPose && !blocked && !missingBake
	useEffect(() => {
		if (!active) setPose(NEUTRAL_ARM_POSE)
	}, [active])
	useEffect(() => {
		if (!previewing && !posing) {
			controller.previewArmMeasurements(null)
			return
		}
		const frame = requestAnimationFrame(() => controller.previewArmMeasurements(
			previewing ? { length, upperArm, forearm, wrist, palmWidth, handLength } : null, posing ? pose : undefined))
		return () => cancelAnimationFrame(frame)
	}, [controller, previewing, posing, pose, length, upperArm, forearm, wrist, palmWidth, handLength])

	return (
		<><ArmSurfaceMeasurement editor={bridge.editor} enabled={active && !blocked && !previewing && !posing} />
		<details className="space-y-2 border-b border-white/10 pb-2">
			<summary className="cursor-pointer text-sm font-medium">{t('Preview arm pose')}</summary>
			<p className="text-xs text-neutral-400">{t(missingBake ? 'Apply visible sketches before posing the arm.' : 'Adjust the pose to see how the sketch follows the skin.')}</p>
			{ARM_POSE_FIELDS.map(({ key, label, min, max }) => (
				<div key={key} className="space-y-1 px-1 pb-1">
					<div className="flex justify-between gap-2 text-xs">
						<span>{t(label)}</span><output>{pose[key]}°</output>
					</div>
					<Slider min={min} max={max} step={1} value={[pose[key]]} disabled={blocked || missingBake}
						thumbLabel={t(label)} onValueChange={([angle]) => setPose(current => ({ ...current, [key]: angle }))} />
				</div>
			))}
			<Button type="button" size="sm" variant="ghost" disabled={!hasPose} onClick={() => setPose(NEUTRAL_ARM_POSE)}>
				{t('Reset arm pose')}
			</Button>
		</details>
		<form aria-label={t('Arm measurements')} className="space-y-2.5 pb-2"
			onSubmit={(event) => {
				event.preventDefault()
				if (!blocked && validArmMeasurements(entered)) bridge.applyArmMeasurements(entered)
			}}>
			<h3 className="flex items-center gap-2 text-sm font-medium"><Ruler size={16} aria-hidden="true" />{t('Arm measurements')}</h3>
			<p className="text-xs leading-snug text-neutral-400">{t('Measure sleeve length from shoulder to wrist along the arm.')}</p>
			<div className="grid gap-1">
				{ARM_MEASUREMENT_FIELDS.map(({ key, label, min, max }) => (
					<label key={key} className="grid min-w-0 grid-cols-[minmax(0,1fr)_4rem_2ch] min-h-8 items-center gap-2 text-sm text-neutral-300">
						<span>{t(label)}</span>
						<input type="number" inputMode="decimal" required min={min} max={max} step={0.1} value={fields[key]}
							className="w-full min-w-0 rounded-full border border-white/15 bg-white/5 px-1.5 py-1 text-right tabular-nums text-neutral-100"
							onChange={(event) => setFields({ ...fields, [key]: event.target.value })} />
						<span aria-hidden="true" className="shrink-0 text-neutral-400">{t('cm')}</span>
					</label>
				))}
			</div>
			<div className="flex flex-wrap gap-2">
				<Button type="submit" size="sm" className="h-auto min-h-8 whitespace-normal"
					disabled={blocked || !changed || !validArmMeasurements(entered)}>
					{t('Apply measurements')}
				</Button>
				<Button type="button" size="sm" variant="ghost" className="h-auto min-h-8 whitespace-normal"
					disabled={blocked || sameArmMeasurements(entered, defaults)}
					onClick={() => setFields(toFields(defaults))}>
					{t('Reset measurements')}
				</Button>
				{changed && (
					<Button type="button" size="sm" variant="ghost" onClick={() => setFields(toFields({ ...defaults, ...current }))}>
						{t('Cancel measurements preview')}
					</Button>
				)}
			</div>
			{previewing && <p role="status" className="text-xs text-neutral-400">{notificationText(t('Preview · apply measurements to save.'))}</p>}
		</form></>
	)
}
