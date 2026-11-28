import { Button } from '@/components/ui/button'
import { useEditorLanguage } from '@/editor/EditorLanguage'

export function UvLayoutSelector({ zoned, onChange }: {
	zoned: boolean
	onChange: (zoned: boolean) => void
}) {
	const { t } = useEditorLanguage()
	return (
		<div role="group" aria-label={t('Sleeve map layout')} className="editor-uv-layout justify-self-center">
			<div className="relative grid grid-cols-2 rounded-full border editor-glass-surface editor-uv-glass-pill p-1">
				<span aria-hidden="true" className={`absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-full bg-white/15 transition-transform duration-200 motion-reduce:transition-none ${zoned ? 'translate-x-full' : ''}`} />
				{([false, true] as const).map(byZone => (
					<Button key={String(byZone)} size="sm" variant="ghost" aria-pressed={zoned === byZone}
						className="relative rounded-full border-0 px-2.5 text-neutral-400 hover:border-0 hover:text-neutral-100 aria-pressed:text-white"
						onClick={() => onChange(byZone)}>
						{t(byZone ? 'By zone' : 'Overview map')}
					</Button>
				))}
			</div>
		</div>
	)
}
