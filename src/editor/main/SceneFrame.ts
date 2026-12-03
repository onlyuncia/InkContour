import type { PerspectiveCamera } from 'three'
import type { Editor } from '@/editor/main/Editor'

export type SceneFrame = { width: number; height: number; left: number; top: number; right: number; bottom: number }

export function applySceneFrame(camera: PerspectiveCamera, frame: SceneFrame) {
	const { width, height, left, top, right, bottom } = frame
	const innerWidth = Math.max(1, width - left - right)
	const innerHeight = Math.max(1, height - top - bottom)
	const fitHeight = Math.min(innerHeight, innerWidth / .85)
	camera.setViewOffset(innerWidth, fitHeight, -left, -top - (innerHeight - fitHeight) / 2, width, height)
}

export function observeSceneFrame(editor: Editor, workspace: HTMLElement) {
	const container = editor.containerElement
	const stage = workspace.querySelector<HTMLElement>('.editor-stage')
	const modelSelector = workspace.querySelector<HTMLElement>('.model-mode-position')
	const toolbar = workspace.querySelector('.editor-floating-toolbar')
	const actions = toolbar?.querySelector('.editor-global-actions')
	const context = toolbar?.querySelector('.editor-context-actions')
	const notices = workspace.querySelector<HTMLElement>('.editor-scene-notices')
	const media = workspace.querySelector('[data-id="media-panel-transition"]')
	const mediaReveal = media?.querySelector<HTMLElement>('.editor-media-reveal')
	const mediaShell = mediaReveal?.querySelector('.editor-media-shell')
	const layers = workspace.querySelector('.editor-layers-panel')
	const compact = matchMedia('(width < 48rem)')
	const rightDocked = matchMedia('(width >= 48rem), (width >= 34rem) and (height <= 32rem) and (orientation: landscape)')
	const mapDocked = matchMedia('(min-width: 80rem)')
	const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
	let mediaProgress = mediaReveal?.getAttribute('aria-hidden') === 'false' ? 1 : 0
	let mediaTick: number | undefined
	const mediaDuration = parseFloat(getComputedStyle(workspace).getPropertyValue('--editor-uv-duration')) || 360
	const motionElements = [mediaShell, mediaReveal, layers]
	const map = workspace.querySelector('[data-id="uv-panel-transition"]')
	let pending = false
	let lastFrame: SceneFrame | undefined
	let noticeMotion: { from: number; to: number; elapsed: number; tick: number } | undefined

	function trackMotion() {
		if (workspace.dataset.uvMoving === 'true' || motionElements.some(element =>
			element?.getAnimations().some(animation => animation.pending || animation.playState === 'running'))) {
			schedule()
		}
	}

	function moveMedia(now: number) {
		if (!mediaReveal) return
		const target = mediaReveal.getAttribute('aria-hidden') === 'false' ? 1 : 0
		if (!rightDocked.matches) {
			mediaProgress = target
			mediaTick = undefined
			return
		}
		if (reducedMotion.matches) mediaProgress = target
		else if (mediaTick !== undefined) {
			const step = Math.min(40, now - mediaTick) / mediaDuration
			mediaProgress = target ? Math.min(1, mediaProgress + step) : Math.max(0, mediaProgress - step)
		}
		mediaTick = mediaProgress === target ? undefined : now
		const eased = mediaProgress * mediaProgress * (3 - 2 * mediaProgress)
		mediaReveal.style.setProperty('--editor-media-reveal-progress', String(eased))
		if (mediaTick !== undefined) schedule()
	}

	function animateNoticeInset(target: number, now: number) {
		const previous = lastFrame?.bottom ?? target
		if (reducedMotion.matches || target === previous) {
			noticeMotion = undefined
			return target
		}
		if (noticeMotion?.to !== target) {
			noticeMotion = { from: previous, to: target, elapsed: 0, tick: now }
		}
		const motion = noticeMotion
		motion.elapsed += Math.min(now - motion.tick, 40)
		motion.tick = now
		const progress = Math.min(1, motion.elapsed / 280)
		if (progress === 1) {
			noticeMotion = undefined
			return target
		}
		schedule()
		const eased = progress * progress * (3 - 2 * progress)
		return motion.from + (target - motion.from) * eased
	}

	function measure() {
		pending = false
		const now = performance.now()
		moveMedia(now)
		const bounds = container.getBoundingClientRect()
		if (!bounds.width || !bounds.height) return
		const workspaceBox = workspace.getBoundingClientRect()
		const toolbarBottom = toolbar?.getBoundingClientRect().bottom ?? bounds.top
		const toolbarHeight = toolbarBottom - workspaceBox.top
		// Use each panel's current edge so reversing a transition follows its actual position.
		const mapLeft = mapDocked.matches ? map?.getBoundingClientRect().left : undefined
		const mediaLeft = rightDocked.matches && mediaShell && media
			? Math.max(mediaShell.getBoundingClientRect().left, media.getBoundingClientRect().left)
			: undefined
		const right = Math.max(0, bounds.right - Math.min(mapLeft ?? bounds.right, mediaLeft ?? bounds.right))
		let selectorBottom = bounds.top
		if (modelSelector) {
			const { width, height } = modelSelector.getBoundingClientRect()
			const actionsBox = actions?.getBoundingClientRect()
			const leftControls = Math.max(bounds.left, context?.getBoundingClientRect().right ?? 0, layers?.getBoundingClientRect().right ?? 0)
			const sharesRow = !compact.matches && actionsBox && actionsBox.height <= height + 4 &&
				actionsBox.left - leftControls >= width + 16
			const selectorTop = sharesRow ? actionsBox.top : toolbarBottom
			// A compact layout puts the layers button beside the selector, below the toolbar.
			const minCenter = (sharesRow ? leftControls : bounds.left + (compact.matches ? 55 : 0)) + width / 2 + 8
			const maxCenter = (sharesRow ? actionsBox.left : bounds.right) - width / 2 - 8
			const desiredCenter = bounds.left + (bounds.width - right) / 2
			const center = Math.min(maxCenter, Math.max(minCenter, desiredCenter))
			modelSelector.style.setProperty('--editor-model-center', `${center - workspaceBox.left}px`)
			modelSelector.style.setProperty('--editor-model-top', `${selectorTop - workspaceBox.top}px`)
			selectorBottom = selectorTop + height
		}
		stage?.style.setProperty('--editor-toolbar-bottom', `${toolbarHeight}px`)
		stage?.style.setProperty('--editor-dock-top', `${Math.max(toolbarBottom, selectorBottom) - workspaceBox.top}px`)
		const top = Math.max(0, Math.max(selectorBottom, toolbarBottom) - bounds.top) + 16
		const bottom = (notices?.offsetHeight ?? 0) + 28
		const frame: SceneFrame = {
			width: bounds.width, height: bounds.height, left: 16,
			right: Math.min(right + 16, bounds.width * .65),
			top: Math.min(top, bounds.height * .55),
			bottom: animateNoticeInset(Math.min(bottom, bounds.height * .26), now),
		}
		if (!lastFrame || (Object.keys(frame) as (keyof SceneFrame)[]).some(key => frame[key] !== lastFrame?.[key])) {
			editor.setSceneFrame(frame)
			lastFrame = frame
		}
		if (notices) notices.style.right = `${right}px`
		trackMotion()
	}

	const schedule = () => { pending = true }
	editor.beforeSceneRender = () => { if (pending) measure() }
	const sizes = new ResizeObserver(schedule)
	for (const element of [container, toolbar, actions, context, layers, modelSelector, notices, media, map]) {
		if (element) sizes.observe(element)
	}
	const visibility = new MutationObserver(schedule)
	for (const element of [media, mediaReveal, map]) {
		if (element) visibility.observe(element, { attributes: true, attributeFilter: ['aria-hidden'] })
	}
	// UV motion updates its CSS progress in its own animation callback. Re-measure
	// before paint so the toolbar cannot move ahead of the selector by a frame.
	const uvProgress = new MutationObserver(measure)
	uvProgress.observe(workspace, { attributes: true, attributeFilter: ['style', 'data-uv-moving', 'data-uv-open'] })
	for (const element of motionElements) {
		element?.addEventListener('transitionrun', schedule)
		element?.addEventListener('transitionend', schedule)
		element?.addEventListener('transitioncancel', schedule)
	}
	window.addEventListener('resize', schedule)
	schedule()
	return () => {
		sizes.disconnect()
		visibility.disconnect()
		uvProgress.disconnect()
		for (const element of motionElements) {
			element?.removeEventListener('transitionrun', schedule)
			element?.removeEventListener('transitionend', schedule)
			element?.removeEventListener('transitioncancel', schedule)
		}
		window.removeEventListener('resize', schedule)
		editor.beforeSceneRender = undefined
	}
}
