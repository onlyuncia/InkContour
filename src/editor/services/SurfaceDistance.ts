import { FrontierQueue } from '@/editor/main/FrontierQueue'
import { Vector3, type Intersection, type Mesh } from 'three'

export class SurfaceDistance {
	private readonly vertices: Vector3[] = []
	private readonly neighbors: Set<number>[] = []
	private readonly welded: number[] = []

	public constructor(mesh: Mesh) {
		const { geometry, matrixWorld } = mesh
		const position = geometry.getAttribute('position')
		const byPosition = new Map<string, number>()
		for (let i = 0; i < position.count; i++) {
			const vertex = new Vector3().fromBufferAttribute(position, i).applyMatrix4(matrixWorld)
			const key = vertex.toArray().map(value => Math.round(value * 1e6)).join(',')
			let index = byPosition.get(key)
			if (index === undefined) {
				index = this.vertices.length
				byPosition.set(key, index)
				this.vertices.push(vertex)
				this.neighbors.push(new Set())
			}
			this.welded.push(index)
		}
		const index = geometry.index
		for (let i = 0; i < (index?.count ?? position.count); i += 3) {
			const a = this.welded[index?.getX(i) ?? i]
			const b = this.welded[index?.getX(i + 1) ?? i + 1]
			const c = this.welded[index?.getX(i + 2) ?? i + 2]
			this.neighbors[a].add(b).add(c)
			this.neighbors[b].add(a).add(c)
			this.neighbors[c].add(a).add(b)
		}
	}

	public between(from: Intersection, to: Intersection): { distance: number; points: Vector3[] } | undefined {
		if (!from.face || !to.face) return
		if (from.faceIndex === to.faceIndex) return { distance: from.point.distanceTo(to.point), points: [from.point, to.point] }
		const vertexIds = ({ a, b, c }: NonNullable<Intersection['face']>) => [this.welded[a], this.welded[b], this.welded[c]]
		const ends = new Set(vertexIds(to.face))
		const frontier = new FrontierQueue()
		const previous = new Int32Array(this.vertices.length).fill(-1)
		const costs = new Float64Array(this.vertices.length).fill(Infinity)
		const heuristic = (index: number) => this.vertices[index].distanceTo(to.point)
		for (const index of vertexIds(from.face)) {
			costs[index] = from.point.distanceTo(this.vertices[index])
			frontier.push(index, costs[index] + heuristic(index))
		}
		for (let entry = frontier.popMin(); entry; entry = frontier.popMin()) {
			const { vertexIndex: current, distance } = entry
			if (distance > costs[current] + heuristic(current)) continue
			if (ends.has(current)) {
				const points = [to.point]
				for (let index = current; index !== -1; index = previous[index]) points.push(this.vertices[index])
				points.push(from.point)
				return { points: points.reverse(), distance }
			}
			for (const next of this.neighbors[current]) {
				const cost = costs[current] + this.vertices[current].distanceTo(this.vertices[next])
				if (cost >= costs[next]) continue
				costs[next] = cost
				previous[next] = current
				frontier.push(next, cost + heuristic(next))
			}
		}
	}
}
