import { Editor } from '@/editor/main/Editor'
import type { ILightingSetup } from '@/editor/main/environment/ILightingSetup'
import { LightingSetup2 } from '@/editor/main/environment/LightingSetup2'
import { PreviewMeshFactory } from '@/editor/main/PreviewMeshFactory'
import { PreviewMeshRepository } from '@/editor/main/PreviewMeshRepository'
import { ARM_PREVIEW_MESH_ID } from '@/editor/main/registerPreviewMeshInstances'
import { Container } from '@/lib/di/container'
import { LoadingManager, PCFSoftShadowMap, PMREMGenerator, ReinhardToneMapping, SRGBColorSpace, Texture, WebGLRenderer } from 'three'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import basisScript from 'three/examples/jsm/libs/basis/basis_transcoder.js?url'
import basisWasm from 'three/examples/jsm/libs/basis/basis_transcoder.wasm?url'

export class EditorFactory {
	private static readonly ENVIRONMENT_MAP_URL = 'assets/environment/blocky_photo_studio_512.ktx2'

	private readonly previewMeshFactory: PreviewMeshFactory = new PreviewMeshFactory()
	private readonly lightingSetup2: ILightingSetup = new LightingSetup2()
	private readonly previewMeshRepository: PreviewMeshRepository =
		this.container.resolve<PreviewMeshRepository>('PreviewMeshRepository')

	public constructor(private readonly container: Container) {}

	public async createEditor(containerElement: HTMLElement): Promise<Editor> {
		const width = containerElement.clientWidth
		const height = containerElement.clientHeight

		const renderer = this.createRenderer(width, height)

		const environmentMap = await this.loadPMREMEnvironment(renderer)

		const previewMeshInstance = this.previewMeshRepository.get(ARM_PREVIEW_MESH_ID)

		return new Editor(
			await this.previewMeshFactory.loadAsset(previewMeshInstance),
			containerElement,
			width,
			height,
			this.lightingSetup2,
			environmentMap,
			renderer,
			this.container
		)
	}

	private createRenderer(width: number, height: number): WebGLRenderer {
		const renderer = new WebGLRenderer({ antialias: true })
		renderer.setSize(width, height)
		renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
		renderer.shadowMap.enabled = true
		renderer.shadowMap.type = PCFSoftShadowMap
		renderer.toneMapping = ReinhardToneMapping

		return renderer
	}

	private async loadPMREMEnvironment(renderer: WebGLRenderer): Promise<Texture> {
		const manager = new LoadingManager().setURLModifier((url) => {
			if (url === 'basis_transcoder.js') return basisScript
			if (url === 'basis_transcoder.wasm') return basisWasm
			return url
		})
		const ktx2Loader = new KTX2Loader(manager)
		ktx2Loader.detectSupport(renderer)

		const texture = await ktx2Loader.loadAsync(import.meta.env.BASE_URL + EditorFactory.ENVIRONMENT_MAP_URL).finally(() => ktx2Loader.dispose())
		texture.colorSpace = SRGBColorSpace

		const pmremGenerator = new PMREMGenerator(renderer)
		pmremGenerator.compileEquirectangularShader()

		const envMap = pmremGenerator.fromEquirectangular(texture).texture

		if (!envMap) {
			texture.dispose()
			pmremGenerator.dispose()
			throw new Error('Failed to generate PMREM environment map')
		}

		texture.dispose()
		pmremGenerator.dispose()

		return envMap
	}
}
