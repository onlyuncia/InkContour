import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Mesh } from 'three'
import { Download, Maximize2, Minimize2, Minus, Plus, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useEditorLanguage } from '@/editor/EditorLanguage'
import { bodyUvZones, createBodyUvMaps, type BodyUvHitMap, type BodyUvLayer, type BodyUvMaps } from '@/editor/services/BodyUvMaps'
import { useUvZoneMotion } from './useUvZoneMotion'
import { UvLayoutSelector } from './UvLayoutSelector'

function UvImage({ source, label, onLoad, onError, hitMap, onSelect }: {
	source: Blob
	label: string
	onLoad?: () => void
	onError?: () => void
	hitMap?: BodyUvHitMap
	onSelect?: (index: number) => void
}) {
	const [url, setUrl] = useState<string>()
	useLayoutEffect(() => {
		const objectUrl = URL.createObjectURL(source)
		setUrl(objectUrl)
		return () => URL.revokeObjectURL(objectUrl)
	}, [source])
	return <img src={url} alt={label} draggable={false} onLoad={onLoad} onError={onError} className={`block h-auto max-w-full object-contain ${hitMap ? 'cursor-crosshair' : ''}`}
		onClick={hitMap && onSelect ? event => {
			const rect = event.currentTarget.getBoundingClientRect()
			const x = Math.min(hitMap.width - 1, Math.floor((event.clientX - rect.left) / rect.width * hitMap.width))
			const y = Math.min(hitMap.height - 1, Math.floor((event.clientY - rect.top) / rect.height * hitMap.height))
			const layer = hitMap.pixels[y * hitMap.width + x]
			if (layer) onSelect(layer - 1)
		} : undefined} />
}

function downloadMap(blob: Blob, name: string) {
	const url = URL.createObjectURL(blob)
	const link = document.createElement('a')
	link.href = url
	link.download = `${name}.png`
	link.click()
	window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function BodyUvPanel({ skin, layers, modelFailed, onReady, onClose, selectedLayerId, onSelectLayer }: {
	skin: Mesh | null
	layers: readonly BodyUvLayer[]
	modelFailed: boolean
	onReady: (ready: boolean) => void
	onClose: () => void
	selectedLayerId: string | null
	onSelectLayer: (id: string) => void
}) {
	const { t } = useEditorLanguage()
	const header = useRef<HTMLElement>(null)
	const viewport = useRef<HTMLDivElement>(null)
	const zoneGrid = useRef<HTMLDivElement>(null)
	const [preview, setPreview] = useState<{ skin: Mesh; layers: readonly BodyUvLayer[]; maps: BodyUvMaps }>()
	const maps = preview?.skin === skin ? preview?.maps : undefined
	const ready = Boolean(maps && preview?.layers === layers)
	const [failed, setFailed] = useState(false)
	const [zoned, setZoned] = useState(false)
	const [expanded, setExpanded] = useState<number | null>(null)
	const [zoom, setZoom] = useState(100)
	const captureZoneMotion = useUvZoneMotion(header, viewport, zoneGrid, expanded)

	useEffect(() => {
		if (failed || modelFailed) onReady(true)
	}, [failed, modelFailed, onReady])
	useEffect(() => {
		let active = true
		setFailed(false)
		const timer = window.setTimeout(() => {
			if (skin) void createBodyUvMaps(skin, layers).then(
				result => { if (active) setPreview({ skin, layers, maps: result }) },
				() => { if (active) setFailed(true) },
			)
		}, 120)
		return () => { active = false; window.clearTimeout(timer) }
	}, [skin, layers])
	useEffect(() => {
		const element = header.current
		if (!element) return
		const update = () => element.parentElement?.style.setProperty('--editor-uv-header-height', `${element.offsetHeight}px`)
		const observer = new ResizeObserver(update)
		observer.observe(element)
		update()
		return () => observer.disconnect()
	}, [])
	useEffect(() => {
		const element = viewport.current
		if (!element || zoned) return
		const pinch = (event: WheelEvent) => {
			if (!event.ctrlKey) return
			event.preventDefault()
			setZoom(value => Math.min(250, Math.max(100, value * Math.exp(-event.deltaY * .008))))
		}
		element.addEventListener('wheel', pinch, { passive: false })
		return () => element.removeEventListener('wheel', pinch)
	}, [zoned])

	const selection = maps?.selection
	const selectedIndex = selectedLayerId && selection ? selection.ids.indexOf(selectedLayerId) + 1 : 0
	const select = (index: number) => {
		const id = selection?.ids[index]
		if (id && ready) onSelectLayer(id)
	}
	const title = `${t('2D sleeve map')} · ${t('Full body')}`
	return (
		<section id="body-uv-panel" aria-label={title}
			className={`editor-rounded-panel editor-uv-shell pointer-events-auto relative flex max-h-full min-h-0 w-full min-w-0 flex-col overflow-hidden ${zoned && expanded === null && maps ? 'editor-uv-fit-zones' : ''}`}>
			<header ref={header} className="editor-uv-controls grid shrink-0 items-center gap-1 p-2">
				<div className="editor-uv-tools">
					<Button variant="ghost" size="icon" aria-label={t('Download body map PNG')} disabled={!ready}
						onClick={() => maps && downloadMap(maps.overview, 'body-uv')}><Download aria-hidden="true" /></Button>
				</div>
				<UvLayoutSelector zoned={zoned} onChange={value => {
					setZoned(value)
					setExpanded(null)
					viewport.current?.scrollTo(0, 0)
				}} />
				<Button variant="ghost" size="icon" className="editor-uv-close justify-self-end" aria-label={t('Close 2D map')}
					onClick={onClose}><X aria-hidden="true" /></Button>
			</header>
			<div ref={viewport} tabIndex={0} aria-label={title} aria-busy={!ready && !failed && !modelFailed}
				className={`editor-uv-scroll min-h-0 flex-auto overscroll-contain p-3 ${zoned ? 'editor-uv-zones-scroll overflow-x-hidden overflow-y-auto' : 'overflow-auto pb-16'}`}>
				{!maps ? (failed || modelFailed) && <p role="status" className="p-3 text-center text-sm text-neutral-300">
					{t(failed ? 'Could not display the 2D map.' : 'Could not load the body model')}
				</p> : <>
					<div ref={zoneGrid} hidden={!zoned} className={!zoned ? 'hidden' : expanded === null ? 'editor-uv-zone-grid grid grid-cols-2 gap-2' : 'grid gap-2'}>
						{bodyUvZones.map((zone, index) => (
							<figure key={zone} hidden={expanded !== null && expanded !== index}
								className={`editor-uv-zone-card editor-glass-surface min-w-0 overflow-hidden rounded-[var(--editor-surface-radius)] border ${selectedIndex && selection?.zones[index].includes(selectedIndex) ? 'border-sky-400/80' : 'border-white/15'}`}>
								<figcaption className="flex min-h-9 items-center gap-1 border-b border-white/10 px-1.5 py-0.5">
									<button type="button" aria-expanded={expanded === index}
										className="flex min-w-0 flex-1 items-center justify-between gap-1 rounded-full px-2 py-1.5 text-left text-xs font-medium text-neutral-300 hover:bg-white/10 aria-expanded:text-white"
										onClick={event => {
											captureZoneMotion(event.currentTarget)
											setExpanded(expanded === index ? null : index)
										}}>
										<span className="truncate">{t(zone)}</span>
										{expanded === index ? <Minimize2 aria-hidden="true" size={13} /> : <Maximize2 aria-hidden="true" size={13} />}
									</button>
									<Button variant="ghost" size="icon" className="size-7 shrink-0 rounded-full"
										aria-label={`${t('Download zone PNG')} · ${t(zone)}`}
										disabled={!ready} onClick={() => downloadMap(maps.zones[index], `body-uv-${zone.toLowerCase().replace(/ /g, '-')}`)}>
										<Download aria-hidden="true" />
									</Button>
								</figcaption>
								<div className="editor-uv-zone-image relative flex min-h-20 items-center justify-center overflow-hidden p-2">
									<UvImage source={maps.previews[index]} label={t(zone)} hitMap={selection?.previews[index]} onSelect={select} />
								</div>
							</figure>
						))}
					</div>
					<div hidden={zoned} style={{ width: `${zoom}%` }}><UvImage source={maps.overview} label={title} hitMap={selection?.overview} onSelect={select}
							onLoad={() => onReady(true)} onError={() => setFailed(true)} /></div>
				</>}
			</div>
			{maps && (failed || modelFailed) && <p role="status" className="px-3 py-2 text-sm">
				{t(failed ? 'Could not display the 2D map.' : 'Could not load the body model')}
			</p>}
			{!zoned && maps && <div className="editor-uv-zoom-position">
				<div className="editor-uv-zoom editor-glass-surface editor-uv-glass-pill flex items-center gap-1 rounded-full border p-1 text-neutral-100">
					<Button variant="ghost" size="icon" aria-label={t('Zoom out')} disabled={zoom <= 100}
						onClick={() => setZoom(Math.max(100, zoom - 25))}><Minus aria-hidden="true" /></Button>
					<span className="min-w-10 text-center text-xs tabular-nums">{Math.round(zoom)}%</span>
					<Button variant="ghost" size="icon" aria-label={t('Zoom in')} disabled={zoom >= 250}
						onClick={() => setZoom(Math.min(250, zoom + 25))}><Plus aria-hidden="true" /></Button>
					<Button variant="ghost" size="icon" aria-label={t('Reset map zoom')} onClick={() => {
						setZoom(100)
						viewport.current?.scrollTo(0, 0)
					}}><RotateCcw aria-hidden="true" /></Button>
				</div>
			</div>}
		</section>
	)
}
