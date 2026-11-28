import type { BodyVariant } from './BodyMeasurements'

export interface SavedBodyTattoo {
	id: string
	name: string
	visible: boolean
	contrast: number
	opacity: number
	image: string
	point: number[]
	orientation: number[]
	size: number[]
}

export type BodyTattooSnapshots = Partial<Record<BodyVariant, SavedBodyTattoo[]>>
