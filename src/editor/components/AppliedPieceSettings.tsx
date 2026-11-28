'use client'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import { MapPieceTransform } from '@/editor/services/MapPieceTransform'
import { Vector2 } from 'three'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { useReactBridgeContext } from '@/editor/hooks/useReactBridge'
import type { AppliedLayer } from '@/editor/components/AppliedPieceItem'

function TattooDimensions({ width, height, onApply }: { width: number; height: number; onApply: (width: number, height: number) => boolean }) {
	const { t } = useEditorLanguage()
	const [values, setValues] = useState([width.toFixed(2), height.toFixed(2)])
	const [locked, setLocked] = useState(true)
	const [error, setError] = useState(false)
	const aspect = width / height
	const update = (index: number, input: string) => {
		const next = values.slice()
		next[index] = input
		const value = Number(input.replace(',', '.'))
		if (locked && value > 0) next[1 - index] = (index === 0 ? value / aspect : value * aspect).toFixed(2)
		setValues(next)
		setError(false)
	}
	return <form className="mt-4 space-y-2 border-t border-white/10 pt-3" onSubmit={event => {
		event.preventDefault()
		const [width, height] = values.map(value => Number(value.replace(',', '.')))
		setError(!onApply(width, height))
	}}>
		<div className="grid grid-cols-2 gap-2">
			{['Tattoo width', 'Tattoo height'].map((label, index) => <label key={label} className="min-w-0 space-y-1 text-xs">
				<span>{t(label)}, {t('cm')}</span>
				<input type="text" inputMode="decimal" required value={values[index]} onChange={event => update(index, event.target.value)}
					className="w-full rounded-full border border-white/15 bg-black/20 px-2 py-1 text-sm tabular-nums" />
			</label>)}
		</div>
		<label className="flex items-center gap-2 text-xs">
			<input type="checkbox" checked={locked} onChange={event => setLocked(event.target.checked)} />
			{t('Lock aspect ratio')}
		</label>
		<Button variant="secondary" size="sm" type="submit">{t('Apply dimensions')}</Button>
		{error && <p role="status" className="text-xs text-amber-200">{t('The tattoo does not fit at these dimensions. Check the size or move it on the model.')}</p>}
	</form>
}

export function AppliedPieceSettings({ piece }: { piece: AppliedLayer }) {
	const { t, language } = useEditorLanguage()
	const reactBridge = useReactBridgeContext()
	const editor = reactBridge?.editor
	const flat = piece.kind === 'drapedPatch' && !piece.circular ? piece.flatBackup : undefined
	if (flat && !flat.geometry.boundingBox) flat.geometry.computeBoundingBox()
	const bounds = flat?.geometry.boundingBox
	const cmPerUnit = flat ? editor?.controller.getArmCentimetersPerUnit() ?? 0 : 0
	const width = piece.kind === 'body' ? piece.widthCm : flat && bounds
		? (bounds.max.x - bounds.min.x) * flat.scale.x * cmPerUnit : undefined
	const height = piece.kind === 'body' ? piece.heightCm : flat && bounds
		? (bounds.max.y - bounds.min.y) * flat.scale.y * cmPerUnit : undefined
	const resize = (targetWidth: number, targetHeight: number) => {
		if (!editor || !width || !height || ![targetWidth, targetHeight].every(n => Number.isFinite(n) && n >= 1.2 && n <= 80)) return false
		if (piece.kind === 'body') return editor.bodyLayers?.resize(piece.id, targetWidth, targetHeight) ?? false
		if (!flat || editor.controller.hasPendingPlacementPreview() || editor.isArmPreviewActive) return false
		const session = new MapPieceTransform(editor, piece)
		const valid = session.preview(null, 0, new Vector2(flat.scale.x * targetWidth / width, flat.scale.y * targetHeight / height))
		return session.finish(valid)
	}

	return (
		<section aria-label={t('Piece settings')} className="border-t border-neutral-800 p-3">
			<h3 className="mb-3 text-xs font-medium text-neutral-300">{t('Piece settings')}</h3>
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs">{t('Contrast')}</span>
				<output className="text-xs tabular-nums text-neutral-400">{piece.contrast.toLocaleString(language)}</output>
			</div>
			<Slider
				className="mt-3"
				thumbLabel={t('Contrast')}
				min={0}
				max={2}
				step={0.01}
				value={[piece.contrast]}
				onValueChange={([contrast]) => {
					if (piece.kind === 'body') reactBridge?.editor.bodyLayers?.update(piece.id, { contrast })
					else reactBridge?.setPlacedMeshContrast(piece.id, contrast)
				}}
			/>
			<div className="mt-4 flex items-center justify-between gap-2">
				<span className="text-xs">{t('Opacity')}</span>
				<output className="text-xs tabular-nums text-neutral-400">
					{piece.opacity.toLocaleString(language, { style: 'percent' })}
				</output>
			</div>
			<Slider
				className="mt-3"
				thumbLabel={t('Opacity')}
				min={0}
				max={100}
				value={[Math.round(piece.opacity * 100)]}
				onValueChange={([opacity]) => {
					if (piece.kind === 'body') reactBridge?.editor.bodyLayers?.update(piece.id, { opacity: opacity / 100 })
					else reactBridge?.setPlacedMeshOpacity(piece.id, opacity / 100)
				}}
			/>
			{Boolean(width && height) &&
				<TattooDimensions key={`${piece.id}:${width}:${height}`} width={width!} height={height!} onApply={resize} />}
		</section>
	)
}
