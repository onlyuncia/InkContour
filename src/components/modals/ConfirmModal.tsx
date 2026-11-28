import { Button } from '@/components/ui/button'
import { useId } from 'react'
import { createPortal } from 'react-dom'

interface ConfirmModalProps {
	isOpen: boolean
	title: string
	description: string
	confirmText: string
	cancelText: string
	confirmVariant?: 'danger' | 'default'
	onConfirm: () => void
	onCancel: () => void
}

export default function ConfirmModal({
	isOpen,
	title,
	description,
	confirmText,
	cancelText,
	confirmVariant = 'default',
	onConfirm,
	onCancel,
}: ConfirmModalProps) {
	const titleId = useId()
	const descriptionId = useId()
	if (!isOpen) return null

	return createPortal(
		<div className="fixed inset-0 z-50 flex items-center justify-center">
			{/* Backdrop */}
			<div className="fixed inset-0 bg-black/50" onClick={onCancel} />

			{/* Modal */}
			<div role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId}
				className="relative z-50 mx-3 max-h-[90dvh] w-full max-w-md overflow-y-auto [scrollbar-width:none] editor-glass-surface rounded-[var(--editor-surface-radius)] border border-white/15 p-4 shadow-lg sm:p-6">
				<h2 id={titleId} className="mb-2 text-lg font-semibold text-neutral-100">{title}</h2>
				<p id={descriptionId} className="mb-6 text-sm text-neutral-400">{description}</p>

				<div className="flex flex-wrap justify-end gap-3">
					<Button variant="outline" onClick={onCancel}>
						{cancelText}
					</Button>
					<Button variant={confirmVariant === 'danger' ? 'destructive' : 'default'} onClick={onConfirm}>
						{confirmText}
					</Button>
				</div>
			</div>
		</div>,
		document.body
	)
}
