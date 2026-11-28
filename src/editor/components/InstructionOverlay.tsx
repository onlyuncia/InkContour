import { useReactBridgeContext } from '@/editor/hooks/useReactBridge'
import { useEditorLanguage } from '@/editor/EditorLanguage'

export function InstructionOverlay({ override }: { override?: string | null }) {
	const { t } = useEditorLanguage()
	const reactBridge = useReactBridgeContext()

	if (override === undefined && (!reactBridge || !reactBridge.state.widgetsVisible)) {
		return null
	}

	const text = override === undefined ? reactBridge?.getHintText() : override
	if (!text) {
		return null
	}

	return (
		<div className="editor-scene-notice editor-glass-surface grid place-items-center px-3">
			<p className="text-center leading-snug">{t(text)}</p>
		</div>
	)
}
