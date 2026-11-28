import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { EditorController } from '@/editor/main/EditorController'
import { MOUSE } from 'three'

/**
 * Keyboard input for viewport navigation and editor history.
 */
export class EditorKeyboardHandler {
	private readonly onKeyDown = (event: KeyboardEvent): void => this.handleKeyDown(event)
	private readonly onKeyUp = (event: KeyboardEvent): void => {
		if (event.code === 'Space') this.stopPan()
	}
	private readonly onBlur = (): void => this.stopPan()
	private previousLeftAction: MOUSE | null | undefined
	private panControls?: OrbitControls
	public spacePanActive = false

	public constructor(private readonly controller: EditorController) {
		window.addEventListener('keydown', this.onKeyDown)
		window.addEventListener('keyup', this.onKeyUp)
		window.addEventListener('blur', this.onBlur)
	}

	public destroy(): void {
		window.removeEventListener('keydown', this.onKeyDown)
		window.removeEventListener('keyup', this.onKeyUp)
		window.removeEventListener('blur', this.onBlur)
		this.stopPan()
	}

	private handleKeyDown(event: KeyboardEvent): void {
		if (event.code === 'Space') {
			const editor = this.controller.editor
			const controls = editor.bodyStudyOpen ? editor.bodyStudyControls : editor.controls
			const target = event.target
			if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
				!controls || this.controller.editor.reactBridge.state.sketchEditorTarget ||
				this.controller.editor.reactBridge.state.discardConfirmVisible || document.querySelector('[aria-modal="true"]') ||
				(target instanceof HTMLElement && (target.isContentEditable || target.closest('button, input, textarea, select, a, [role="slider"]')))) return
			event.preventDefault()
			if (!this.spacePanActive) {
				const { renderer } = editor
				this.panControls = controls
				this.previousLeftAction = controls.mouseButtons.LEFT
				controls.mouseButtons.LEFT = MOUSE.PAN
				renderer.domElement.classList.add('cursor-grab!', 'active:cursor-grabbing!')
				this.spacePanActive = true
			}
			return
		}
		if (this.controller.editor.bodyStudyOpen || event.defaultPrevented || event.isComposing || event.altKey ||
			!(event.ctrlKey || event.metaKey) || event.code !== 'KeyZ') {
			return
		}

		const target = event.target
		if (target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))) {
			return
		}

		event.preventDefault()
		if (event.shiftKey) {
			this.controller.historyController.redo()
		} else {
			this.controller.historyController.undo()
		}
	}

	private stopPan(): void {
		if (!this.spacePanActive) return
		const { renderer } = this.controller.editor
		if (this.panControls) this.panControls.mouseButtons.LEFT = this.previousLeftAction
		this.panControls = undefined
		renderer.domElement.classList.remove('cursor-grab!', 'active:cursor-grabbing!')
		this.spacePanActive = false
	}
}
