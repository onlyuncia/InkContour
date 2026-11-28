import { Button } from '@/components/ui/button'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import { BODY_MEASUREMENT_FIELDS, DEFAULT_BUST_SIZE, sameBodyMeasurements, validBodyMeasurements, type BodyMeasurementProfile, type BodyMeasurements } from '@/editor/services/BodyMeasurements'
import { useEffect, useMemo, useState } from 'react'

const format = (measures: BodyMeasurements) => Object.fromEntries(
	BODY_MEASUREMENT_FIELDS.map(({ key }) => [key, String(measures[key] ?? DEFAULT_BUST_SIZE)]),
) as Record<keyof BodyMeasurements, string>

export function BodyMeasurementsSettings({ profile, current, active, blocked, hasTattoos, preview, save }: {
	profile: BodyMeasurementProfile
	current: BodyMeasurements
	active: boolean
	blocked: boolean
	hasTattoos: boolean
	preview: (measures: BodyMeasurements | null) => void
	save: (measures: BodyMeasurements) => boolean
}) {
	const { t } = useEditorLanguage()
	const [fields, setFields] = useState(() => format(current))
	const [failed, setFailed] = useState(false)
	useEffect(() => {
		setFields(format(current))
		setFailed(false)
	}, [current, active])
	useEffect(() => () => preview(null), [preview])

	const entered = useMemo(() => Object.fromEntries(
		BODY_MEASUREMENT_FIELDS.filter(({ key }) => key !== 'bust' || profile.variant === 'female')
			.map(({ key }) => [key, Number(fields[key])]),
	) as BodyMeasurements, [fields, profile.variant])
	const changed = !sameBodyMeasurements(entered, current)
	const supported = profile.supports(entered)
	const previewing = active && changed && supported && !blocked && !failed
	useEffect(() => {
		if (!previewing) {
			preview(null)
			return
		}
		const frame = requestAnimationFrame(() => preview(entered))
		return () => cancelAnimationFrame(frame)
	}, [entered, preview, previewing])

	const show = (measures: BodyMeasurements) => {
		setFields(format(measures))
		setFailed(false)
	}

	return <form aria-label={t('Body measurements')} className="space-y-2.5" onSubmit={event => {
		event.preventDefault()
		if (active && !blocked && supported && changed) setFailed(!save(entered))
	}}>
		{(['Body dimensions', 'Arm dimensions'] as const).map(group => (
			<fieldset key={group} disabled={blocked} className="grid min-w-0 gap-1">
				<legend className="mb-1 text-xs text-neutral-400">{t(group)}</legend>
				{BODY_MEASUREMENT_FIELDS.filter(field => field.group === group && (field.key !== 'bust' || profile.variant === 'female')).map(({ key, label, min, max }) => (
					<label key={key} className="grid min-h-8 min-w-0 grid-cols-[minmax(0,1fr)_4rem_2ch] items-center gap-2 text-sm text-neutral-300">
						<span>{t(label)}</span>
						<input type="number" min={min} max={max} step={key === 'bust' ? 1 : 0.1} required inputMode="decimal" value={fields[key]}
							className="w-full min-w-0 rounded-full border border-white/15 bg-white/5 px-1.5 py-1 text-right tabular-nums text-neutral-100"
							onChange={event => {
								setFields(previous => ({ ...previous, [key]: event.target.value }))
								setFailed(false)
							}} />
						<span aria-hidden="true" className="text-neutral-400">{key === 'bust' ? '%' : t('cm')}</span>
					</label>
				))}
			</fieldset>
		))}
		<div className="flex flex-wrap gap-2">
			<Button type="submit" size="sm" disabled={blocked || !supported || !changed}>{t('Apply measurements')}</Button>
			<Button type="button" size="sm" variant="ghost" disabled={blocked || sameBodyMeasurements(entered, profile.defaults)}
				onClick={() => show(profile.defaults)}>{t('Reset measurements')}</Button>
			{changed && <Button type="button" size="sm" variant="ghost" onClick={() => show(current)}>
				{t('Cancel measurements preview')}
			</Button>}
		</div>
		{previewing && <p role="status" className="text-xs text-neutral-400">
			{t(hasTattoos ? 'Tattoo positions update when you apply the measurements.' : 'Preview · apply measurements to save.')}
		</p>}
		{changed && validBodyMeasurements(entered) && !supported && <p role="status" className="text-xs text-neutral-400">
			{t('These measurements are outside the supported proportions for this model.')}
		</p>}
		{failed && <p role="alert" className="text-xs text-red-300">{t('A placed sketch would no longer fit at its original size.')}</p>}
	</form>
}
