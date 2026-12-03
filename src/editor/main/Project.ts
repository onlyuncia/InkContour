import { PlacedMeshList } from '@/editor/main/PlacedMeshList'
import type { BodyMeasurementSettings, BodyVariant } from '@/editor/services/BodyMeasurements'

import type { BodyTattooSnapshots } from '@/editor/services/BodyTattooSnapshot'

export type ArmSide = 'left' | 'right'

export interface ProjectModel {
	mode: 'arm' | 'body'
	variant: BodyVariant
	armSide?: ArmSide
}

export const DEFAULT_PROJECT_MODEL: ProjectModel = { mode: 'body', variant: 'male' }

export interface CameraView {
	position: [number, number, number]
	target: [number, number, number]
	zoom: number
}

export class Project {
	private model = DEFAULT_PROJECT_MODEL
	private readonly modelListeners = new Set<() => void>()
	public bodyTattoos: BodyTattooSnapshots = {}
	public storedCameraView: CameraView | null = null
	private bodyMeasurements: BodyMeasurementSettings = {}
	private readonly bodyMeasurementListeners = new Set<() => void>()
	public readonly placedMeshList: PlacedMeshList = new PlacedMeshList()
	private readonly listeners = new Set<() => void>()

	public subscribe(listener: () => void): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	public notifyChanged(): void {
		for (const listener of this.listeners) listener()
	}

	public getModel = () => this.model

	public subscribeModel = (listener: () => void) => {
		this.modelListeners.add(listener)
		return () => this.modelListeners.delete(listener)
	}

	public setModel(model: ProjectModel, save = true) {
		if (model.mode === this.model.mode && model.variant === this.model.variant && (model.armSide ?? 'left') === (this.model.armSide ?? 'left')) return
		this.model = model
		for (const listener of this.modelListeners) listener()
		if (save) this.notifyChanged()
	}

	public getBodyMeasurements = () => this.bodyMeasurements

	public subscribeBodyMeasurements = (listener: () => void) => {
		this.bodyMeasurementListeners.add(listener)
		return () => this.bodyMeasurementListeners.delete(listener)
	}

	public setBodyMeasurements(value: BodyMeasurementSettings, save = true) {
		this.bodyMeasurements = value
		for (const listener of this.bodyMeasurementListeners) listener()
		if (save) this.notifyChanged()
	}
}
