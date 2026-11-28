import { MESH_BAKE_CONSTANTS } from '@/editor/constants'
import { Editor } from '@/editor/main/Editor'
import type { Piece } from '@/editor/main/PlacedMeshList'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import { MeshPhysicalMaterial, RepeatWrapping, ShaderMaterial, Texture, WebGLRenderTarget } from 'three'

/**
 * Composites cached bakedLayers (Piece.bakedTarget, produced by PatchBaker) onto the
 * body's editable texture - cheap, synchronous, cache-only, no BVH/search work of its own. Runs
 * after every command (see EditorController.refreshBakeAndVisibility) so the body texture never
 * goes stale/blank while a background bake is in flight.
 */
export class BodyTextureComposer {
	private highlightSelection = false
	private readonly listeners = new Set<() => void>()
	private readonly targets = new Map<number, [WebGLRenderTarget, WebGLRenderTarget]>()

	public constructor(private readonly editor: Editor) {}

	public destroy(): void {
		this.listeners.clear()
		for (const pair of this.targets.values()) pair.forEach((target) => target.dispose())
	}

	public subscribe(listener: () => void): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	public setSelectionHighlight(enabled: boolean): void {
		this.highlightSelection = enabled
		this.editor.controller.refreshBakeAndVisibility()
	}

	public isSelectionHighlighted(): boolean {
		return this.highlightSelection
	}

	/** Cheap, synchronous, cache-only composite - runs after every command so visuals never go stale. */
	public compositeAll(excludeId?: string | null): void {
		const body = this.editor.previewMesh
		const materials = Array.isArray(body.mesh.material) ? body.mesh.material : [body.mesh.material]
		const originals = [body.originalHandTexture, body.originalEditableTexture]
		for (const [index, material] of materials.entries()) {
			const original = originals[index]
			if (material instanceof MeshPhysicalMaterial && original) this.compositeTile(index, material, original, excludeId)
		}
		for (const listener of this.listeners) listener()
	}

	private compositeTile(index: number, material: MeshPhysicalMaterial, originalTexture: Texture, excludeId?: string | null): void {
		const layers = this.editor.controller.project.placedMeshList
			.getAll()
			.filter((entry) => entry.visible && entry.opacity > 0 && entry.kind === 'drapedPatch' && entry.id !== excludeId && entry.bakedTarget?.has(index))

		let currentSource: Texture = originalTexture
		if (layers.length > 0) {
			let [readTarget, writeTarget] = this.getTargets(index)
			const selectedId = this.highlightSelection ? this.editor.controller.getSelectedPlacedMeshId() : null
			for (const layer of layers) {
				this.renderInkOver(currentSource, originalTexture, layer.bakedTarget!.get(index)!.texture, layer, writeTarget, layer.id === selectedId)
				currentSource = writeTarget.texture
				;[readTarget, writeTarget] = [writeTarget, readTarget]
			}
		}

		material.map = currentSource
		material.needsUpdate = true
	}

	private getTargets(index: number): [WebGLRenderTarget, WebGLRenderTarget] {
		const existing = this.targets.get(index)
		if (existing) return existing
		const size = MESH_BAKE_CONSTANTS.BAKE_RESOLUTION
		const pair: [WebGLRenderTarget, WebGLRenderTarget] = [
			new WebGLRenderTarget(size, size, { wrapS: RepeatWrapping }),
			new WebGLRenderTarget(size, size, { wrapS: RepeatWrapping }),
		]
		this.targets.set(index, pair)
		return pair
	}

	/** Tint against the original skin and composite ink over the layers below it. */
	private renderInkOver(base: Texture, skin: Texture, layer: Texture, appearance: Pick<Piece, 'contrast' | 'opacity'>, target: WebGLRenderTarget, highlight: boolean): void {
		const material = new ShaderMaterial({
			uniforms: {
				uBase: { value: base }, uSkin: { value: skin }, uLayer: { value: layer },
				uContrast: { value: appearance.contrast }, uOpacity: { value: appearance.opacity }, uHighlight: { value: highlight },
			},
			vertexShader: /* glsl */ `
				varying vec2 vUv;
				void main() {
					vUv = uv;
					gl_Position = vec4(position.xy, 0.0, 1.0);
				}
			`,
			fragmentShader: /* glsl */ `
				varying vec2 vUv;
				uniform sampler2D uBase;
				uniform sampler2D uSkin;
				uniform sampler2D uLayer;
				uniform float uContrast;
				uniform float uOpacity;
				uniform bool uHighlight;
				void main() {
					vec4 base = texture2D(uBase, vUv);
					vec4 layer = texture2D(uLayer, vUv);
					vec3 contrasted = clamp((layer.rgb - 0.5) * uContrast + 0.5, 0.0, 1.0);
					float paper = min(layer.r, min(layer.g, layer.b));
					float inkAlpha = uOpacity * layer.a * (1.0 - smoothstep(0.85, 1.0, paper));
					vec3 inkColor = texture2D(uSkin, vUv).rgb * contrasted;
					if (uHighlight) inkColor = mix(inkColor, vec3(0.04, 0.77, 0.86), 0.65);
					vec3 outColor = mix(base.rgb, inkColor, inkAlpha);
					float outAlpha = inkAlpha + base.a * (1.0 - inkAlpha);
					gl_FragColor = vec4(outColor, outAlpha);
				}
			`,
		})

		const quad = new FullScreenQuad(material)
		const renderer = this.editor.renderer
		const previousTarget = renderer.getRenderTarget()
		renderer.setRenderTarget(target)
		quad.render(renderer)
		renderer.setRenderTarget(previousTarget)

		quad.dispose()
		material.dispose()
	}
}
