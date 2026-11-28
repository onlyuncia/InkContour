import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

export function useUvZoneMotion(
	header: RefObject<HTMLElement>,
	viewport: RefObject<HTMLDivElement>,
	zoneGrid: RefObject<HTMLDivElement>,
	expandedZone: string | number | null,
) {
	const zoneMotion = useRef<{ element: HTMLElement; rect: DOMRect; height: number } | null>(null)
	const zoneAnimations = useRef<Animation[]>([])

	useLayoutEffect(() => {
		const motion = zoneMotion.current
		zoneMotion.current = null
		zoneAnimations.current.forEach((animation) => animation.cancel())
		zoneAnimations.current = []
		const scrollArea = viewport.current
		if (scrollArea) delete scrollArea.dataset.zoneAnimating
		const panel = header.current?.parentElement
		if (!motion || !panel || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

		const target = motion.element.getBoundingClientRect()
		if (!motion.rect.width || !motion.rect.height || !target.width || !target.height) return
		const timing = { duration: 380, easing: 'cubic-bezier(.22, 1, .36, 1)' }
		const offsetX = motion.rect.left - target.left
		const offsetY = motion.rect.top - target.top
		const scaleX = motion.rect.width / target.width
		const scaleY = motion.rect.height / target.height
		zoneAnimations.current.push(motion.element.animate([
			{ transformOrigin: 'top left', transform: 'translate(' + offsetX + 'px, ' + offsetY + 'px) scale(' + scaleX + ', ' + scaleY + ')' },
			{ transformOrigin: 'top left', transform: 'none' },
		], timing))

		const targetHeight = panel.getBoundingClientRect().height
		if (Math.abs(motion.height - targetHeight) > 1) {
			zoneAnimations.current.push(panel.animate([
				{ height: motion.height + 'px' },
				{ height: targetHeight + 'px' },
			], timing))
		}

		if (expandedZone === null) {
			for (const card of zoneGrid.current?.querySelectorAll('figure') ?? []) {
				if (card === motion.element) continue
				zoneAnimations.current.push(card.animate([{ opacity: 0 }, { opacity: 1 }], {
					duration: 300, delay: 65, easing: 'ease-out', fill: 'backwards',
				}))
			}
		}
		if (scrollArea) {
			const animations = zoneAnimations.current
			scrollArea.dataset.zoneAnimating = "true"
			void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
				if (zoneAnimations.current === animations) delete scrollArea.dataset.zoneAnimating
			})
		}
	}, [expandedZone, header, viewport, zoneGrid])

	useEffect(() => () => zoneAnimations.current.forEach((animation) => animation.cancel()), [])

	return (button: HTMLButtonElement) => {
		const element = button.closest('figure')
		const panel = header.current?.parentElement
		if (element && panel) {
			zoneMotion.current = { element, rect: element.getBoundingClientRect(), height: panel.getBoundingClientRect().height }
		}
	}
}
