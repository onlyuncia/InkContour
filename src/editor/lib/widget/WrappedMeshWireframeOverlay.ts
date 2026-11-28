import { MESH_WRAP_CONSTANTS, VERTEX_SLIDE_CONSTANTS } from '@/editor/constants'
import { LineBasicMaterial, LineSegments, Mesh, type Object3D, WireframeGeometry } from 'three'

/**
 * Shows the selected, wrapped placed mesh's actual triangle edges - lets the
 * user see how the decal's geometry sits on the body (sizing, curvature,
 * folding) while fine-tuning vertices. The overlay scene keeps it visible
 * when the patch itself is rendered through the baked texture.
 */
export class WrappedMeshWireframeOverlay {
	private readonly line: LineSegments<WireframeGeometry, LineBasicMaterial>

	public constructor(private readonly mesh: Mesh, private readonly scene: Object3D, depthTest = false) {
		const material = new LineBasicMaterial({
			color: VERTEX_SLIDE_CONSTANTS.WIREFRAME_COLOR,
			depthTest,
			depthWrite: false,
			transparent: true,
			opacity: 0.9,
		})
		if (depthTest) {
			// GPU line interpolation can place a coplanar edge behind the skin.
			// Bias the line in clip space so the margin stays effective as the camera zooms out.
			material.onBeforeCompile = shader => {
				shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>',
					'#include <project_vertex>\ngl_Position.z -= 0.00001 * gl_Position.w;')
			}
		}

		this.line = new LineSegments(new WireframeGeometry(mesh.geometry), material)
		this.line.renderOrder = 1000
		this.line.name = 'WrappedMeshWireframeOverlay'
		this.line.matrixAutoUpdate = false
		this.syncTransform()
		this.scene.add(this.line)
	}

	public syncTransform(): void {
		this.mesh.updateMatrixWorld(true)
		this.line.matrix.copy(this.mesh.matrixWorld)
		this.line.matrixWorldNeedsUpdate = true
	}

	public setPlacementValid(valid: boolean): void {
		this.line.material.color.set(valid ? MESH_WRAP_CONSTANTS.PREVIEW_VALID_COLOR : MESH_WRAP_CONSTANTS.PREVIEW_INVALID_COLOR)
	}

	/** Rebuilds the wireframe from the mesh's current geometry - call after wrap/unwrap or any vertex drag. */
	public refresh(): void {
		this.line.geometry.dispose()
		this.line.geometry = new WireframeGeometry(this.mesh.geometry)
		this.syncTransform()
	}

	public destroy(): void {
		this.scene.remove(this.line)
		this.line.geometry.dispose()
		this.line.material.dispose()
	}
}
