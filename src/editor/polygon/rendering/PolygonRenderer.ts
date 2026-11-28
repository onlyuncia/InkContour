import { REGION_EDITOR_CONSTANTS } from '@/editor/constants'
import { getRegionOutlinePoints } from '@/editor/lib/utils/RegionOutline'
import { RegionEditorController, PolygonSnapshot } from '@/editor/polygon/RegionEditorController'
import { Container, Graphics } from 'pixi.js'

/**
 * Draws every polygon's outline, fill and vertex handles - selected vs
 * unselected polygons get distinct color/weight so selection state is
 * always visible. Knows nothing about interaction or hit testing; it
 * only reads controller.getState() and redraws on change.
 */
export class PolygonRenderer {
	private readonly polygonGraphics: Graphics = new Graphics()
	private readonly vertexGraphics: Graphics = new Graphics()
	private unsubscribe: (() => void) | null = null

	public init(stage: Container, controller: RegionEditorController): void {
		stage.addChild(this.polygonGraphics)
		stage.addChild(this.vertexGraphics)

		this.unsubscribe = controller.subscribe(() => this.redraw(controller))
		this.redraw(controller)
	}

	public destroy(): void {
		this.unsubscribe?.()
		this.unsubscribe = null
		this.polygonGraphics.destroy()
		this.vertexGraphics.destroy()
	}

	private redraw(controller: RegionEditorController): void {
		this.polygonGraphics.clear()
		this.vertexGraphics.clear()

		for (const polygon of controller.getState().polygons) {
			if (polygon.selected || !polygon.closed) this.drawPolygon(polygon)
		}
	}

	private drawPolygon(polygon: PolygonSnapshot): void {
		if (polygon.points.length === 0) {
			return
		}

		const c = REGION_EDITOR_CONSTANTS
		const strokeColor = polygon.selected ? c.SELECTED_STROKE_COLOR : c.UNSELECTED_STROKE_COLOR
		const strokeWidth = polygon.selected ? c.SELECTED_STROKE_WIDTH : c.UNSELECTED_STROKE_WIDTH
		const fillColor = polygon.selected ? c.SELECTED_FILL_COLOR : c.UNSELECTED_FILL_COLOR
		const fillAlpha = polygon.selected ? c.SELECTED_FILL_ALPHA : c.UNSELECTED_FILL_ALPHA
		const vertexColor = polygon.selected ? c.SELECTED_VERTEX_COLOR : c.UNSELECTED_VERTEX_COLOR
		const vertexRadius = polygon.selected ? c.SELECTED_VERTEX_RADIUS : c.UNSELECTED_VERTEX_RADIUS

		const outlinePoints = getRegionOutlinePoints(polygon.kind, polygon.points)

		const closedOutline = polygon.closed || polygon.kind === "aarect"
		if (closedOutline) {
			this.polygonGraphics.poly(outlinePoints, true).fill({ color: fillColor, alpha: fillAlpha })
		}
		this.polygonGraphics.poly(outlinePoints, closedOutline).stroke({ width: strokeWidth + 1.5, color: 0x111111, alpha: 0.65 })
		this.polygonGraphics.poly(outlinePoints, closedOutline).stroke({ width: strokeWidth, color: strokeColor, alpha: 0.9 })

		for (const point of outlinePoints) {
			this.vertexGraphics.circle(point.x, point.y, vertexRadius + 1)
			this.vertexGraphics.fill({ color: 0x111111, alpha: 0.72 })
			this.vertexGraphics.circle(point.x, point.y, vertexRadius)
			this.vertexGraphics.fill({ color: vertexColor, alpha: 0.23 })
			this.vertexGraphics.stroke({ width: 1, color: strokeColor, alpha: 0.9 })
		}
	}
}
