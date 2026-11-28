import { GlassTooltip } from '@/components/ui/tooltip'
'use client'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import { Button } from '@/components/ui/button'
import { AppliedPieceThumbnail } from '@/editor/components/AppliedPieceThumbnail'
import { useReactBridgeContext } from '@/editor/hooks/useReactBridge'
import type { Piece } from '@/editor/main/PlacedMeshList'
import type { BodyLayer } from '@/editor/services/BodyStudy'
import type { PieceThumbnailService } from '@/editor/services/PieceThumbnailService'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Eye, EyeOff, GripVertical, Pencil } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'

export type AppliedLayer = Piece | BodyLayer

interface AppliedPieceItemProps {
	piece: AppliedLayer
	thumbnailService: PieceThumbnailService
	dropEdge?: "before" | "after"
	selectedId?: string | null
	busy?: boolean
}

export function AppliedPieceItem(props: AppliedPieceItemProps) {
	const { piece } = props
	const { t } = useEditorLanguage()
	const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: piece.id })
	const label = piece.name || t('Layer') + ' ' + (piece.stackIndex + 1)

	return (
		<div id={`applied-piece-${piece.id}`} ref={setNodeRef} className="relative shrink-0"
			style={{ transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0 : 1 }}>
			{props.dropEdge && <span aria-hidden="true" className={`pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-cyan-300 ${props.dropEdge === "before" ? "-top-0.5" : "-bottom-0.5"}`} />}
			<AppliedPieceRow {...props} dragHandle={
				<button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners}
					aria-label={t('Reorder layer') + ' · ' + label}
					className="editor-layer-action shrink-0 touch-none cursor-grab rounded p-0.5 text-neutral-400 hover:text-white active:cursor-grabbing">
					<GripVertical size={16} aria-hidden="true" />
				</button>
			} />
		</div>
	)
}

export function AppliedPieceRow({ piece, thumbnailService, dragHandle, selectedId, busy }: AppliedPieceItemProps & { dragHandle?: ReactNode }) {
	const reactBridge = useReactBridgeContext()
	const { t } = useEditorLanguage()
	const [draft, setDraft] = useState<string | null>(null)
	const name = piece.name || t('Layer') + ' ' + (piece.stackIndex + 1)
	const isSelected = selectedId === piece.id
	const visibilityLabel = t(piece.visible ? 'Hide layer' : 'Show layer') + ' · ' + name
	const preview = !dragHandle

	const rename = (value: string) => {
		if (piece.kind === 'body') reactBridge?.editor.bodyLayers?.update(piece.id, { name: value })
		else reactBridge?.renamePlacedMesh(piece.id, value)
		setDraft(null)
	}
	const select = () => {
		if (piece.kind === 'body') reactBridge?.editor.bodyLayers?.select(piece.id)
		else reactBridge?.requestSelectPlacedMesh(piece.id)
	}
	const toggleVisibility = () => {
		if (piece.kind === 'body') reactBridge?.editor.bodyLayers?.update(piece.id, { visible: !piece.visible })
		else reactBridge?.setPlacedMeshVisibility(piece.id, !piece.visible)
	}

	return (
		<div aria-hidden={preview || undefined} ref={(node) => { if (node) node.inert = preview }}
			className={`editor-layer-row flex min-w-0 items-center gap-1 rounded-xl border px-1 py-0.5 ${
				isSelected ? 'border-neutral-400 bg-[var(--editor-control-muted)]' : 'border-neutral-800 bg-[var(--editor-control-track)] hover:border-neutral-600'
			}`}>
			<GlassTooltip label={visibilityLabel}><Button type="button" variant="ghost" size="icon" className="size-6 shrink-0"
				aria-label={visibilityLabel} disabled={busy || piece.kind === 'regionMesh'}
				onClick={toggleVisibility}>
				{piece.visible ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
			</Button></GlassTooltip>
			<div className={`relative flex min-w-0 flex-1 items-center gap-2 text-xs ${piece.visible ? '' : 'opacity-50'}`}>
				{piece.kind === 'body'
					? <img src={piece.thumbnail} alt="" draggable={false} className="block size-8 shrink-0 rounded bg-neutral-950 object-contain" />
					: <AppliedPieceThumbnail piece={piece} thumbnailService={thumbnailService} compact />}
				{draft === null ? (
					<GlassTooltip label={name}><button type="button" onClick={select} disabled={busy || (piece.kind === 'body' && !piece.visible)}
						onDoubleClick={() => setDraft(piece.name)} aria-pressed={isSelected}
						className="min-w-0 flex-1 truncate text-left before:absolute before:inset-0">
						{name}
					</button></GlassTooltip>
				) : (
					<input type="text" aria-label={t('Layer name')} autoFocus maxLength={80} value={draft}
						placeholder={t('Layer') + ' ' + (piece.stackIndex + 1)}
						className="min-w-0 flex-1 border-0 bg-transparent p-0 text-inherit outline-none"
						onFocus={(event) => event.currentTarget.select()}
						onChange={(event) => setDraft(event.target.value)}
						onBlur={(event) => rename(event.target.value)}
						onKeyDown={(event) => {
							if (event.nativeEvent.isComposing) return
							if (event.key === 'Enter') event.currentTarget.blur()
							if (event.key === 'Escape') setDraft(null)
						}} />
				)}
			</div>
			<GlassTooltip label={t('Rename layer')}><Button type="button" variant="ghost" size="icon" className="editor-layer-action size-6 shrink-0"
				aria-label={t('Rename layer') + ' · ' + name}
				onClick={() => setDraft(piece.name)}>
				<Pencil aria-hidden="true" />
			</Button></GlassTooltip>
			{dragHandle ?? <span className="shrink-0 p-0.5 text-neutral-400"><GripVertical size={16} aria-hidden="true" /></span>}
		</div>
	)
}
