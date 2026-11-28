'use client'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import { useReactBridgeContext } from '@/editor/hooks/useReactBridge'
import { Piece } from '@/editor/main/PlacedMeshList'
import { PieceThumbnailService } from '@/editor/services/PieceThumbnailService'
import { useEffect, useState } from 'react'
import { WebGLRenderer } from 'three'

interface AppliedPieceThumbnailProps {
	piece: Piece
	thumbnailService: PieceThumbnailService
	compact?: boolean
}

export function AppliedPieceThumbnail({ piece, thumbnailService, compact }: AppliedPieceThumbnailProps) {
	const { t } = useEditorLanguage()
	const reactBridge = useReactBridgeContext()
	const [thumbnail, setThumbnail] = useState<string | null>(null)

	useEffect(() => {
		const renderer: WebGLRenderer | undefined = reactBridge?.getRenderer()
		if (!renderer) {
			return
		}
		setThumbnail(thumbnailService.generateThumbnail(piece, renderer))
	}, [piece, thumbnailService, reactBridge])

	return (
		<img
			src={thumbnail ?? undefined}
			alt={compact ? '' : `${t('Applied piece')} ${piece.stackIndex + 1}`}
			draggable={false}
			className={compact ? 'block size-8 shrink-0 rounded bg-neutral-950 object-contain' : 'block size-24 rounded bg-neutral-900 object-contain shadow-lg'}
		/>
	)
}
