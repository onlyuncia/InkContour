import { useEffect } from 'react'
import { createLiquidGlass, supportsRefraction } from '@/editor/vendor/nordify-glass/liquid-glass'

const surfaces = '.editor-global-actions, .editor-rounded-panel, .editor-glass-surface:not(.editor-glass-tooltip)'

export function useEditorGlass() {
	useEffect(() => {
		if (!supportsRefraction) return
		const mounted = new Map<HTMLElement, () => void>()
		let frame = 0

		const sync = () => {
			frame = 0
			const visible = new Set(
				Array.from(document.querySelectorAll<HTMLElement>(surfaces)).filter((element) =>
					!element.closest('[hidden], [data-state="inactive"], .editor-uv-settings, .editor-language-menu, .editor-model-menu, .editor-modal-frame') &&
					(!element.closest('.editor-uv-panel-motion') || element.matches('.editor-uv-shell, .editor-uv-glass-pill'))
				)
			)
			for (const [element, dispose] of mounted) {
				if (visible.has(element)) continue
				dispose()
				mounted.delete(element)
			}
			for (const element of visible) {
				if (mounted.has(element)) continue
				const layer = document.createElement('span')
				layer.className = 'editor-nordify-surface'
				layer.setAttribute('aria-hidden', 'true')
				layer.setAttribute('data-lg-dark', '')
				const radius = Math.min(parseFloat(getComputedStyle(element).borderTopLeftRadius) || 23, element.clientHeight / 2 || 23)
				element.prepend(layer)
				const blur = element.classList.contains("editor-uv-zone-card") ? 8 : 0.35
				const glass = createLiquidGlass(layer, { radius, blur, saturate: 1, rim: 1.45, reflect: false, promote: false })
				element.dataset.nordifyGlass = 'true'
				const alignWithScroll = () => {
					layer.style.translate = element.scrollLeft + 'px ' + element.scrollTop + 'px'
				}
				element.addEventListener('scroll', alignWithScroll, { passive: true })
				alignWithScroll()
				mounted.set(element, () => {
					element.removeEventListener('scroll', alignWithScroll)
					glass.destroy()
					layer.remove()
					delete element.dataset.nordifyGlass
				})
			}
		}

		const observer = new MutationObserver((records) => {
			const changed = records.some((record) => record.type === 'attributes' || [record.addedNodes, record.removedNodes].some(
				(nodes) => Array.from(nodes).some((node) => node instanceof Element && (node.matches(surfaces) || node.querySelector(surfaces)))
			))
			if (changed && !frame) frame = requestAnimationFrame(sync)
		})
		observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-expanded', 'data-state', 'hidden'] })
		sync()
		return () => {
			observer.disconnect()
			cancelAnimationFrame(frame)
			for (const dispose of mounted.values()) dispose()
		}
	}, [])
}
