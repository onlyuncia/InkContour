import { useEditorLanguage } from '@/editor/EditorLanguage'

export function ViewportShortcuts({ fullBody }: { fullBody: boolean }) {
	const { t } = useEditorLanguage()
	const modifier = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'

	return <aside className="editor-viewport-shortcuts pointer-events-none absolute z-10 hidden select-none md:block" aria-label={t('Shortcuts')}>
		<dl className="grid gap-2.5 text-xs">
			<div>
				<dt><kbd>{t('Space')}</kbd></dt>
				<dd>{t('Hold and drag to pan')}</dd>
			</div>
			{!fullBody && <>
				<div>
					<dt><kbd>{modifier}</kbd><kbd>Z</kbd></dt>
					<dd>{t('Undo')}</dd>
				</div>
				<div>
					<dt><kbd>{modifier}</kbd><kbd>Shift</kbd><kbd>Z</kbd></dt>
					<dd>{t('Redo')}</dd>
				</div>
			</>}
		</dl>
	</aside>
}
