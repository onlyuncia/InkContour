import { notificationText, useEditorLanguage } from '@/editor/EditorLanguage'
import ConfirmModal from '@/components/modals/ConfirmModal'
import { Button } from '@/components/ui/button'
import { GlassTooltip } from '@/components/ui/tooltip'
import { FalloffRadiusControl } from '@/editor/components/FalloffRadiusControl'
import { RelaxControl } from '@/editor/components/RelaxControl'
import { useReactBridgeContext } from '@/editor/hooks/useReactBridge'
import { ArrowDownToLine, ArrowUpFromLine, Grid2X2, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'

export function StampToolBar() {
	const { t } = useEditorLanguage()
	const reactBridge = useReactBridgeContext()
	const [seam, setSeam] = useState(0)
	const [circularId, setCircularId] = useState<string | null>(null)
	const [circularFailed, setCircularFailed] = useState(false)
	const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

	const controller = reactBridge?.editor.controller
	const selected = controller?.getSelectedPlacedMesh()
	const previewId = circularId && reactBridge?.state.selectedPlacedMeshId === circularId &&
		reactBridge.state.selectionContextMenuVisible && (!reactBridge.state.selectedPlacedMeshWrapped || selected?.circular) ? circularId : null

	useEffect(() => {
		if (!previewId || !controller) return
		return () => controller.closeCircularWrapPreview(previewId)
	}, [controller, previewId])

	useEffect(() => {
		if (previewId) controller?.setCircularWrapPreview(previewId, seam, (valid) => setCircularFailed(!valid))
	}, [controller, previewId, seam])

	if (!reactBridge) {
		return null
	}

	const { state } = reactBridge

	if (!state.selectedPlacedMeshId || !state.selectionContextMenuVisible) {
		return null
	}

	const isWrapped = state.selectedPlacedMeshWrapped
	const fitting = reactBridge.editor.controller.getSelectTool().isFitting()
	const canWrap = state.selectedPlacedMeshWrapPreviewValid === true
	const wrapLabel = t(canWrap ? 'Apply' : state.selectedPlacedMeshWrapPreviewValid === false ? "Can't wrap here" : 'Checking…')
	const circularLabel = t(isWrapped ? 'Edit seam' : '360° wrap')


	const handleConfirmDelete = () => {
		reactBridge.handleDelete()
		setDeleteConfirmOpen(false)
	}

	return (
		<div data-id="selection-context-menu" className="flex min-w-0 flex-wrap items-center gap-1">
			<ConfirmModal
				isOpen={state.discardConfirmVisible}
				title={state.selectedPlacedMeshEverWrapped ? t("Cancel placement?") : t("Discard piece?")}
				description={t("This piece hasn't been applied yet. Continuing removes it from the canvas.")}
				confirmText={state.selectedPlacedMeshEverWrapped ? t("Cancel placement") : t("Discard")}
				cancelText={t("Keep editing")}
				confirmVariant="danger"
				onCancel={() => reactBridge.cancelDiscard()}
				onConfirm={() => reactBridge.confirmDiscard()}
			/>

			<div className="editor-selection-actions editor-glass-surface flex shrink-0 items-center gap-1 rounded-full border p-1">
				{isWrapped && !selected?.circular && (
					<GlassTooltip label={t("Fine tune mesh")}>
						<Button variant={fitting ? "secondary" : "ghost"} size="icon" aria-label={t("Fine tune mesh")} aria-pressed={fitting}
							onClick={() => reactBridge.setFitting(!fitting)}>
							<Grid2X2 aria-hidden="true" />
						</Button>
					</GlassTooltip>
				)}
				<GlassTooltip label={t("Delete")}>
					<Button variant="ghost" size="icon" aria-label={t("Delete")} onClick={() => setDeleteConfirmOpen(true)}>
						<Trash2 aria-hidden="true" />
					</Button>
				</GlassTooltip>
				{isWrapped && (
					<GlassTooltip label={t("Pick up")}>
						<Button variant="ghost" size="icon" aria-label={t("Pick up")} onClick={() => reactBridge.handleUnwrap()}>
							<ArrowUpFromLine aria-hidden="true" />
						</Button>
					</GlassTooltip>
				)}
				{!isWrapped && !previewId && (
					<GlassTooltip label={wrapLabel}>
						<Button variant="ghost" size="icon" aria-label={wrapLabel}
							className="disabled:pointer-events-auto" disabled={!canWrap} onClick={() => reactBridge.handleWrap()}>
							<ArrowDownToLine aria-hidden="true" />
						</Button>
					</GlassTooltip>
				)}
				{selected?.sourceShape.kind === 'aarect' && (!isWrapped || selected.circular) && (
					<GlassTooltip label={circularLabel}>
						<Button variant="ghost" size="icon" aria-label={circularLabel} aria-pressed={previewId === selected.id}
							onClick={() => {
								const opening = previewId !== selected.id
								if (opening && selected.circular) setSeam(controller!.getCircularSeamAngle(selected))
								setCircularId(opening ? selected.id : null)
								setCircularFailed(false)
							}}>
							<RotateCw aria-hidden="true" />
						</Button>
					</GlassTooltip>
				)}
			</div>
			{fitting && <FalloffRadiusControl />}
			{fitting && <RelaxControl />}
			<ConfirmModal
				isOpen={deleteConfirmOpen}
				title={t("Delete piece?")}
				description={t("This removes the selected piece from the canvas.")}
				confirmText={t("Delete")}
				cancelText={t("Cancel")}
				confirmVariant="danger"
				onCancel={() => setDeleteConfirmOpen(false)}
				onConfirm={handleConfirmDelete}
			/>

			{selected?.sourceShape.kind === 'aarect' && (!isWrapped || selected.circular) && (
				<>
					{circularId === selected.id && (
						<>
							<label className="flex items-center gap-2 text-sm">
								{t('Seam angle')}
								<input type="range" min={0} max={359} value={seam} onChange={(event) => {
									setSeam(Number(event.target.value))
									setCircularFailed(false)
								}} />
								<span>{seam}°</span>
							</label>
							<Button variant="secondary" size="sm" disabled={circularFailed} onClick={() => {
								const succeeded = isWrapped ? controller!.changeCircularSeam(seam) : reactBridge.handleWrap(seam)
								if (succeeded) controller!.closeCircularWrapPreview(selected.id)
								setCircularFailed(!succeeded)
								if (succeeded) setCircularId(null)
							}}>{t(isWrapped ? 'Apply seam' : 'Apply around arm')}</Button>
							{isWrapped && <Button variant="ghost" size="sm" onClick={() => setCircularId(null)}>{t('Cancel')}</Button>}
							{circularFailed && <span role="status" className="text-sm">{notificationText(t('Move or resize the piece to fit a closed section of the arm.'))}</span>}
						</>
					)}
				</>
			)}
		</div>
	)
}
