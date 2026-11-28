import type { ReactBridge } from '@/editor/main/ReactBridge'
import { captureProject, clearProjectPlacements, DEFAULT_PROJECT_IMAGES, MAX_PROJECT_FILE_SIZE, parseProject, restoreProject } from '@/editor/main/ProjectFile'
import type { ProjectFile, ProjectImage } from '@/editor/main/ProjectFile'
import { useEffect, useRef, useState } from 'react'

const STORE = 'drafts'

interface ProjectVariant { id: string; name: string; snapshot: ProjectFile }

function openDraftDatabase(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open('tattoo-sleeve-studio', 1)
		request.onupgradeneeded = () => request.result.createObjectStore(STORE)
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

function readDraft(database: IDBDatabase, id: string): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const request = database.transaction(STORE).objectStore(STORE).get(id)
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

function writeDraft(database: IDBDatabase, id: string, file: ProjectFile | ProjectVariant[] | null): Promise<void> {
	return new Promise((resolve, reject) => {
		const tx = database.transaction(STORE, 'readwrite')
		tx.oncomplete = () => resolve()
		tx.onabort = () => reject(tx.error)
		const store = tx.objectStore(STORE)
		if (file === null) store.delete(id)
		else store.put(file, id)
	})
}

function updateStoredVariants(database: IDBDatabase, key: string, update: (current: ProjectVariant[]) => ProjectVariant[]) {
	return new Promise<ProjectVariant[]>((resolve, reject) => {
		const tx = database.transaction(STORE, 'readwrite')
		const store = tx.objectStore(STORE)
		const request = store.get(key)
		let next: ProjectVariant[]
		request.onsuccess = () => {
			next = update(Array.isArray(request.result) ? request.result : [])
			store.put(next, key)
		}
		tx.oncomplete = () => resolve(next)
		tx.onabort = () => reject(tx.error)
	})
}

export function useProjectPersistence(bridge: ReactBridge | null, projectId: string) {
	const [variants, setVariants] = useState<ProjectVariant[]>([])
	const [workingCopy, setWorkingCopy] = useState<ProjectFile | null>(null)
	const variantKey = projectId + ":variants"
	const workingKey = projectId + ":variant-working-copy"
	const [images, setImages] = useState(DEFAULT_PROJECT_IMAGES)
	const imageRef = useRef(images)
	const [ready, setReady] = useState(false)
	const [busy, setBusy] = useState(false)
	const [status, setStatus] = useState<string | null>(null)
	const [fileNotice, setFileNotice] = useState<{ message: string; error?: boolean }>()
	const database = useRef<IDBDatabase | null>(null)
	const operation = useRef(0)
	const revision = useRef(0)
	const clearing = useRef(false)

	const replaceImages = (next: ProjectImage[]) => {
		imageRef.current = next
		setImages(next)
	}

	const saveDraft = (current: ReactBridge) => {
		const db = database.current
		if (!db || clearing.current) return
		const attempt = ++revision.current
		try {
			setStatus('Saving draft…')
			void writeDraft(db, projectId, captureProject(current, imageRef.current)).then(
				() => { if (attempt === revision.current) setStatus('Draft saved locally.') },
				() => { if (attempt === revision.current) setStatus('Could not autosave. Save a project file to keep your work.') },
			)
		} catch {
			setStatus('Could not autosave. Save a project file to keep your work.')
		}
	}

	useEffect(() => {
		if (!bridge) return
		const attempt = ++operation.current
		const isCurrent = () => operation.current === attempt
		let connection: IDBDatabase | null = null
		let unsubscribe: (() => void) | undefined
		setReady(false)
		void (async () => {
			try {
				connection = await openDraftDatabase()
				if (!isCurrent()) {
					connection.close()
					return
				}
				database.current = connection
				const [draft, storedVariants, storedWorkingCopy] = await Promise.all([
					readDraft(connection, projectId), readDraft(connection, variantKey), readDraft(connection, workingKey),
				])
				if (isCurrent()) {
					setVariants(Array.isArray(storedVariants) ? storedVariants : [])
					try { setWorkingCopy(storedWorkingCopy ? parseProject(storedWorkingCopy) : null) }
					catch { setWorkingCopy(null) }
				}
				if (draft !== undefined && isCurrent()) {
					replaceImages(await restoreProject(bridge, parseProject(draft), isCurrent))
					setStatus('Local draft restored.')
				}
			} catch (error) {
				if (isCurrent()) {
					console.error('Could not restore the local draft:', error)
					setStatus('Could not restore the local draft.')
				}
			} finally {
				if (isCurrent()) {
					unsubscribe = bridge.editor.controller.project.subscribe(() => saveDraft(bridge))
					setReady(true)
				}
			}
		})()
		return () => {
			operation.current++
			revision.current++
			unsubscribe?.()
			database.current = null
			connection?.close()
		}
	}, [bridge, projectId, variantKey, workingKey])

	const updateImages = (update: (current: ProjectImage[]) => ProjectImage[]) => {
		replaceImages(update(imageRef.current))
		if (bridge) saveDraft(bridge)
	}

	const openProject = async (file: File, confirmReplace: () => boolean) => {
		if (!bridge || !ready || busy) return
		const current = operation.current
		const isCurrent = () => current === operation.current
		setBusy(true)
		try {
			if (file.size > MAX_PROJECT_FILE_SIZE) throw new Error('Project file too large.')
			const project = parseProject(JSON.parse(await file.text()))
			if (!isCurrent() || !confirmReplace()) return
			const next = await restoreProject(bridge, project, isCurrent)
			if (!isCurrent()) return
			replaceImages(next)
			setWorkingCopy(null)
			if (database.current) void writeDraft(database.current, workingKey, null).catch(() => {})
			setFileNotice({ message: 'Project opened.' })
			saveDraft(bridge)
		} catch (error) {
			if (isCurrent()) {
				console.error('Could not open the project file:', error)
				setFileNotice({ message: 'Could not open this project file.', error: true })
			}
		} finally {
			if (isCurrent()) setBusy(false)
		}
	}

	const downloadProject = () => {
		if (!bridge || !ready || busy) return
		try {
			const blob = new Blob([JSON.stringify(captureProject(bridge, imageRef.current))], { type: 'application/json' })
			if (blob.size > MAX_PROJECT_FILE_SIZE) throw new Error('Project file too large.')
			const url = URL.createObjectURL(blob)
			const link = document.createElement('a')
			link.href = url
			link.download = 'inkcontour.tattoo.json'
			link.click()
			window.setTimeout(() => URL.revokeObjectURL(url), 1000)
		} catch {
			setStatus('Could not export the project file.')
		}
	}

	const saveVariant = async (name: string) => {
		const db = database.current
		const trimmedName = name.trim()
		if (!bridge || !db || !ready || busy || !trimmedName || bridge.editor.controller.hasPendingPlacementPreview()) return
		const attempt = operation.current
		setBusy(true)
		try {
			const variant = { id: crypto.randomUUID(), name: trimmedName, snapshot: captureProject(bridge, imageRef.current) }
			const next = await updateStoredVariants(db, variantKey, current => [...current, variant])
			if (attempt === operation.current) {
				setVariants(next)
				setStatus('Variant saved')
			}
		} catch {
			if (attempt === operation.current) setStatus('Could not save the variant')
		} finally {
			if (attempt === operation.current) setBusy(false)
		}
	}

	const deleteVariant = async (id: string) => {
		const db = database.current
		if (!db || !ready || busy || clearing.current) return
		const attempt = operation.current
		setBusy(true)
		try {
			const next = await updateStoredVariants(db, variantKey, current => current.filter(variant => variant.id !== id))
			if (attempt === operation.current) {
				setVariants(next)
				setStatus('Variant deleted')
			}
		} catch {
			if (attempt === operation.current) setStatus('Could not delete the variant')
		} finally {
			if (attempt === operation.current) setBusy(false)
		}
	}

	const openVariant = async (id: string | null) => {
		const db = database.current
		const snapshot = id === null ? workingCopy : variants.find((item) => item.id === id)?.snapshot
		if (!bridge || !db || !snapshot || !ready || busy || bridge.editor.controller.hasPendingPlacementPreview()) return
		const attempt = operation.current
		const isCurrent = () => attempt === operation.current
		setBusy(true)
		try {
			const previous = id === null ? null : workingCopy ?? captureProject(bridge, imageRef.current)
			if (id !== null && !workingCopy) await writeDraft(db, workingKey, previous)
			const next = await restoreProject(bridge, parseProject(snapshot), isCurrent)
			if (!isCurrent()) return
			replaceImages(next)
			setWorkingCopy(previous)
			if (id === null) void writeDraft(db, workingKey, null).catch(() => {})
			saveDraft(bridge)
		} catch {
			if (isCurrent()) setStatus('Could not open the variant')
		} finally {
			if (isCurrent()) setBusy(false)
		}
	}

	const clearDraft = async () => {
		const db = database.current
		if (!bridge || !db || !ready || busy || clearing.current || bridge.state.placementPreparing) return
		clearing.current = true
		const attempt = operation.current
		++revision.current
		setBusy(true)
		try {
			await new Promise<void>((resolve, reject) => {
				const transaction = db.transaction(STORE, 'readwrite')
				transaction.oncomplete = () => resolve()
				transaction.onabort = () => reject(transaction.error)
				const store = transaction.objectStore(STORE)
				for (const key of [projectId, variantKey, workingKey]) store.delete(key)
			})
			if (attempt !== operation.current) return
			await clearProjectPlacements(bridge)
			if (attempt === operation.current) {
				setVariants([])
				setWorkingCopy(null)
				setStatus('Local draft cleared.')
			}
		} catch {
			if (attempt === operation.current) setStatus('Could not clear the local draft.')
		} finally {
			clearing.current = false
			if (attempt === operation.current) setBusy(false)
		}
	}

	return { images, updateImages, variants, saveVariant, openVariant, deleteVariant, hasWorkingCopy: workingCopy !== null, ready, busy, status, fileNotice, openProject, downloadProject, clearDraft }
}
