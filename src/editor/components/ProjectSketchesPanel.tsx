import { useEditorLanguage } from '@/editor/EditorLanguage'
import { Upload, X } from 'lucide-react'

interface RuntimeProjectImage {
	id: string
	imageUrl: string
	cutoutUrl?: string
}

interface ProjectImagesPanelProps {
	projectImages: RuntimeProjectImage[]
	onImageDelete: (imageId: string) => void
	onImageClick: (image: RuntimeProjectImage) => void
	onFilesSelected: (files: FileList | null) => void
	onDragOver: (e: React.DragEvent) => void
	onDragLeave: (e: React.DragEvent) => void
	onDrop: (e: React.DragEvent) => void
	isDragging: boolean
	fileInputRef: React.RefObject<HTMLInputElement>
}

export function ProjectSketchesPanel({
	projectImages,
	onImageDelete,
	onImageClick,
	onFilesSelected,
	onDragOver,
	onDragLeave,
	onDrop,
	isDragging,
	fileInputRef,
}: ProjectImagesPanelProps) {
	const { t } = useEditorLanguage()
	const handleSkeletonClick = () => {
		if (!fileInputRef.current) {
			throw new Error('File input ref is not available')
		}
		fileInputRef.current.click()
	}

	return (
		<div>
			<div className="grid grid-cols-2 gap-2">
				<button
					type="button"
					onClick={handleSkeletonClick}
					onDragOver={onDragOver}
					onDragLeave={onDragLeave}
					onDrop={onDrop}
					className={`col-span-2 rounded-xl border overflow-hidden transition-colors ${
						isDragging
							? 'border-neutral-500 bg-neutral-800/80'
							: 'border-neutral-700 border-dashed'
					}`}
				>
					<div className="flex min-h-12 w-full items-center justify-center gap-2 px-3 py-1">
						<Upload aria-hidden="true" className="size-4 shrink-0 text-neutral-300" />
						<p className="text-xs text-neutral-300">{isDragging ? t("Drop") : t("Upload")}</p>
					</div>
					<input
						ref={fileInputRef}
						type="file"
						accept="image/*"
						multiple
						onChange={(e) => {
							onFilesSelected(e.target.files)
							e.currentTarget.value = ''
						}}
						className="hidden"
					/>
				</button>
				{projectImages.map((image) => {
					return (
						<ProjectImage
							key={image.id}
							image={image}
							onImageDelete={onImageDelete}
							onImageClick={onImageClick}
						/>
					)
				})}
			</div>
		</div>
	)
}

interface ProjectImageProps {
	image: RuntimeProjectImage
	onImageDelete: (imageId: string) => void
	onImageClick: (image: RuntimeProjectImage) => void
}

function ProjectImage({ image, onImageDelete, onImageClick }: ProjectImageProps) {
	const { t } = useEditorLanguage()
	// Uploaded images already store the original filename as the ID prefix.
	const name = image.id.replace(/-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, '') || t('Project image')
	return (
		<div className="editor-sketch-card relative min-w-0 overflow-hidden rounded-xl border border-white/10 hover:border-white/25">
			<button type="button" onClick={() => onImageClick(image)}
				className="block w-full text-left focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-neutral-400">
				<span className="editor-sketch-image block aspect-[3/4] bg-neutral-800/65 p-1.5">
					<img src={image.cutoutUrl ?? image.imageUrl} alt="" className="block h-full w-full object-contain" />
				</span>
				<span className="block truncate border-t border-white/10 px-2 py-1.5 text-xs text-neutral-300">{name}</span>
			</button>
			<button type="button" onClick={() => onImageDelete(image.id)}
				aria-label={t('Delete sketch') + ' · ' + name}
				className="editor-sketch-delete absolute right-2 top-2 z-10 grid size-7 place-items-center rounded-full border border-white/20 bg-transparent transition-opacity">
				<X aria-hidden="true" className="h-3 w-3 text-white" />
			</button>
		</div>
	)
}
