import { useEditorLanguage } from '@/editor/EditorLanguage'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Slider } from '@/components/ui/slider'
import { useClickOutside } from '@/editor/hooks/useClickOutside'
import { useReactBridgeContext } from '@/editor/hooks/useReactBridge'
import { Lightbulb, Rotate3d, Settings } from 'lucide-react'
import { useRef, useState } from 'react'

export function ViewSettings() {
	const { t } = useEditorLanguage()
	const reactBridge = useReactBridgeContext()

	const [open, setOpen] = useState(false)
	const [rotationSpeed, setRotationSpeed] = useState(() => reactBridge?.editor.automaticRotationSpeed ?? 4)
	const triggerRef = useRef<HTMLButtonElement>(null)
	const contentRef = useRef<HTMLDivElement>(null)

	useClickOutside([triggerRef, contentRef], () => setOpen(false), open)

	if (!reactBridge) {
		return null
	}

	const { lightRotation } = reactBridge.state

	const handleLightRotationChange = (values: number[]) => {
		const rotation = values[0]
		reactBridge.setLightRotation(rotation)
	}

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button ref={triggerRef} variant="ghost" size="icon" aria-label={t("View settings")}>
					<Settings className="h-4 w-4" />
				</Button>
			</PopoverTrigger>
			<PopoverContent
				ref={contentRef}
				data-id="view-settings-panel"
				className="editor-uv-settings w-80 max-w-[calc(100vw-1.5rem)] p-2"
				align="end"
				side="bottom"
				sideOffset={12}
			>
				<div className="grid gap-2">
					<div className="border-b border-white/10 px-2 pb-1.5 pt-1">
						<h4 className="font-bold text-sm">{t("View Settings")}</h4>
					</div>

					<div className="space-y-3 px-2 pb-3">
						<Label htmlFor="light-rotation" className="text-sm flex items-center gap-2">
							<Lightbulb className="w-4 h-4" />
							{t("Light Position")}
						</Label>
						<div className="mt-4">
							<Slider
								id="light-rotation"
								min={-Math.PI}
								max={Math.PI}
								step={0.01}
								value={[lightRotation]}
								onValueChange={handleLightRotationChange}
							/>
						</div>
					</div>
					<div className="space-y-3 border-t border-white/10 px-2 pb-3 pt-2">
						<div className="flex items-center justify-between gap-2">
							<Label className="flex items-center gap-2 text-sm">
								<Rotate3d className="size-4" aria-hidden="true" />
								{t('Rotation speed')}
							</Label>
							<span className="text-xs tabular-nums text-neutral-400">{rotationSpeed}°/s</span>
						</div>
						<Slider thumbLabel={t('Rotation speed')} min={1} max={18} step={1} value={[rotationSpeed]}
							onValueChange={([speed]) => {
								setRotationSpeed(speed)
								reactBridge.editor.automaticRotationSpeed = speed
							}} />
					</div>
				</div>
			</PopoverContent>
		</Popover>
	)
}
