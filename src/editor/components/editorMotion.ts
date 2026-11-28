export function animateCard(element: HTMLElement, source: DOMRect, reverse = false): Animation | undefined {
	if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
	const target = element.getBoundingClientRect()
	if (!source.width || !source.height || !target.width || !target.height) return
	const frames: Keyframe[] = [
		{ transformOrigin: 'top left', transform: `translate(${source.left - target.left}px, ${source.top - target.top}px) scale(${source.width / target.width}, ${source.height / target.height})` },
		{ transformOrigin: 'top left', transform: 'none' },
	]
	return element.animate(reverse ? frames.reverse() : frames, {
		duration: reverse ? 200 : 260,
		easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
		fill: reverse ? 'forwards' : 'none',
	})
}
