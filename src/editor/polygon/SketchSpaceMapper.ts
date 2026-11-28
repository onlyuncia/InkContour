import { PolygonPoint } from '@/editor/polygon/PolygonPoint'

/**
 * Converts between Pixi canvas-pixel coordinates and normalized 0..1
 * sketch-space coordinates, using the fitted sprite's bounds within the
 * canvas. Since the sprite is scaled uniformly (aspect-preserving), the
 * 0..1 fraction along its width/height is stable regardless of canvas
 * size - that's what gets persisted, not raw pixel positions.
 */
export class SketchSpaceMapper {
	public constructor(
		private readonly originX: number,
		private readonly originY: number,
		private readonly width: number,
		private readonly height: number
	) {}

	public contains(point: PolygonPoint): boolean {
		const { x, y } = this.toNormalized(point)
		return x >= 0 && x <= 1 && y >= 0 && y <= 1
	}

	public clamp(point: PolygonPoint): PolygonPoint {
		return this.fromNormalized(this.toNormalized(point))
	}

	public toNormalized(point: PolygonPoint): PolygonPoint {
		return {
			x: (point.x - this.originX) / this.width,
			y: (point.y - this.originY) / this.height,
		}
	}

	public fromNormalized(point: PolygonPoint): PolygonPoint {
		return {
			x: this.originX + Math.max(0, Math.min(1, point.x)) * this.width,
			y: this.originY + Math.max(0, Math.min(1, point.y)) * this.height,
		}
	}
}
