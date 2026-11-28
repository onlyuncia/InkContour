import { GlassTooltip } from '@/components/ui/tooltip'
'use client'
import { AppliedPieceItem, AppliedPieceRow, type AppliedLayer } from '@/editor/components/AppliedPieceItem'
import { AppliedPieceSettings } from '@/editor/components/AppliedPieceSettings'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import { Button } from '@/components/ui/button'
import { useReactBridgeContext } from '@/editor/hooks/useReactBridge'
import { Piece } from '@/editor/main/PlacedMeshList'
import { PieceThumbnailService } from '@/editor/services/PieceThumbnailService'
import type { BodyTattooState } from '@/editor/services/BodyStudy'
import {
	DndContext,
	DragEndEvent,
	DragOverlay,
	DragOverEvent,
	DragStartEvent,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	useSensor,
	useSensors,
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Layers, PanelLeftClose } from 'lucide-react'

export function AppliedPiecesStack({ bodyState }: { bodyState?: BodyTattooState }) {
	const reactBridge = useReactBridgeContext()
	const { t } = useEditorLanguage()
	const [thumbnailService] = useState(() => new PieceThumbnailService())
	const [expanded, setExpanded] = useState(false)
	const [armPieces, setArmPieces] = useState<Piece[]>([])
	const pieces: AppliedLayer[] = bodyState ? [...bodyState.layers].reverse() : armPieces
	const selectedId = bodyState ? bodyState.selectedLayerId : reactBridge?.state.selectedPlacedMeshId
	const [draggingId, setDraggingId] = useState<string | null>(null)
	const [dropTarget, setDropTarget] = useState<{ id: string; edge: "before" | "after" } | null>(null)

	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
		useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
	)

	useEffect(() => {
		if (!reactBridge) {
			return
		}
		const syncPieces = (): void => setArmPieces(reactBridge.getPlacedMeshes().reverse())
		syncPieces()
		return reactBridge.subscribe(syncPieces)
	}, [reactBridge])

	const handleDragStart = (event: DragStartEvent): void => {
		setDraggingId(String(event.active.id))
	}

	const handleDragOver = ({ active, over }: DragOverEvent) => {
		const from = pieces.findIndex((piece) => piece.id === active.id)
		const to = pieces.findIndex((piece) => piece.id === over?.id)
		setDropTarget(from < 0 || to < 0 || from === to ? null : { id: pieces[to].id, edge: from < to ? "after" : "before" })
	}

	const handleDragEnd = (event: DragEndEvent): void => {
		setDraggingId(null)
		setDropTarget(null)
		const { active, over } = event
		if (!over || active.id === over.id) {
			return
		}
		const from = pieces.find((piece) => piece.id === active.id)
		const to = pieces.find((piece) => piece.id === over.id)
		if (!from || !to) {
			return
		}
		if (bodyState) reactBridge?.editor.bodyLayers?.reorder(from.stackIndex, to.stackIndex)
		else reactBridge?.movePlacedMesh(from.stackIndex, to.stackIndex)
	}

	const handleDragCancel = (): void => {
		setDraggingId(null)
		setDropTarget(null)
	}

	const draggingPiece = pieces.find((piece) => piece.id === draggingId)
	const selected = pieces.find((piece) => piece.id === selectedId)

	return (
		<aside aria-label={t('Layers')} data-expanded={expanded}
			className={`editor-panel-motion editor-rounded-panel editor-layers-panel m-2 flex max-h-[28dvh] shrink-0 flex-col overflow-hidden md:max-h-[calc(100%-1rem)] md:self-start ${expanded ? 'md:w-52' : 'md:w-14'}`}
		>
			<div className="editor-layers-header relative flex shrink-0 items-center">
				<h2 aria-hidden={!expanded} className={`editor-panel-motion pointer-events-none absolute left-12 flex items-center gap-2 whitespace-nowrap text-sm font-medium ${expanded ? 'translate-x-0 opacity-100' : '-translate-x-2 opacity-0'}`}>
					{t('Layers')}
				</h2>
				<GlassTooltip label={t('Expand layers')} disabled={expanded}><Button variant="ghost" size="icon" className={expanded ? "editor-layers-collapse" : "editor-glass-surface"} aria-expanded={expanded} aria-controls="applied-pieces-panel"
					aria-label={t(expanded ? 'Collapse layers' : 'Expand layers')} onClick={() => setExpanded(!expanded)}>
					{expanded ? <PanelLeftClose aria-hidden="true" /> : <Layers aria-hidden="true" />}
				</Button></GlassTooltip>
			</div>
			<div className={`editor-panel-motion grid min-h-0 ${expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
				<div id="applied-pieces-panel" ref={(node) => { if (node) node.inert = !expanded }} aria-hidden={!expanded}
					className={`editor-panel-motion flex min-h-0 flex-col overflow-y-auto md:w-52 md:overflow-hidden ${expanded ? 'translate-x-0 opacity-100' : '-translate-x-2 opacity-0'}`}>
					{pieces.length === 0 && <p className="p-3 text-xs text-neutral-400">{t('No placed layers yet')}</p>}
					<DndContext
						sensors={sensors}
						collisionDetection={closestCenter}
						onDragStart={handleDragStart}
						onDragOver={handleDragOver}
						onDragEnd={handleDragEnd}
						onDragCancel={handleDragCancel}
					>
						<SortableContext items={pieces.map((piece) => piece.id)} strategy={verticalListSortingStrategy}>
							<div className="flex min-h-0 flex-col gap-1 px-2 py-2 md:overflow-y-auto">
								{pieces.map((piece) => (
									<AppliedPieceItem key={piece.id} piece={piece} thumbnailService={thumbnailService}
										selectedId={selectedId} busy={bodyState?.busy}
										dropEdge={dropTarget?.id === piece.id ? dropTarget.edge : undefined} />
								))}
							</div>
						</SortableContext>
						{createPortal(
							<DragOverlay adjustScale={false}>
								{draggingPiece && (
									<AppliedPieceRow piece={draggingPiece} thumbnailService={thumbnailService} />
								)}
							</DragOverlay>,
							document.body
						)}
					</DndContext>
					{selected && <AppliedPieceSettings piece={selected} />}
				</div>
			</div>
		</aside>
	)
}
