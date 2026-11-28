import { useId, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export function ModelSelect<Value extends string>({ label, value, options, disabled, onChange }: {
	label: string
	value: Value
	options: readonly { value: Value; label: string }[]
	disabled?: boolean
	onChange: (value: Value) => void
}) {
	const labelId = useId()
	const valueId = useId()
	const optionRefs = useRef<(HTMLButtonElement | null)[]>([])
	const [open, setOpen] = useState(false)
	const search = useRef({ text: '', time: 0 })
	const selected = Math.max(0, options.findIndex(option => option.value === value))

	return <div className="grid gap-1.5 text-sm">
		<span id={labelId} className="px-1 text-neutral-300">{label}</span>
		<Popover open={open && !disabled} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button type="button" variant="ghost" disabled={disabled} aria-haspopup="listbox"
					aria-labelledby={`${labelId} ${valueId}`}
					onKeyDown={event => {
						if (event.key === 'Escape' && open) {
							event.preventDefault()
							event.stopPropagation()
							setOpen(false)
							return
						}
						if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
						event.preventDefault()
						setOpen(true)
					}}
					className="editor-glass-surface editor-model-select h-9 w-full justify-between gap-3 rounded-full border px-3.5 pr-4">
					<span id={valueId} className="min-w-0 truncate">{options[selected]?.label}</span>
					<ChevronDown aria-hidden="true" className="shrink-0 text-neutral-300" />
				</Button>
			</PopoverTrigger>
			<PopoverContent role="listbox" aria-labelledby={labelId} align="start" sideOffset={6} collisionPadding={8}
				className="editor-model-menu z-[70] grid w-[var(--radix-popover-trigger-width)] gap-1 p-1.5"
				onOpenAutoFocus={event => {
					event.preventDefault()
					search.current = { text: '', time: 0 }
					optionRefs.current[selected]?.focus()
				}}
				onKeyDown={event => {
					const index = optionRefs.current.indexOf(document.activeElement as HTMLButtonElement)
					const last = options.length - 1
					let next: number
					switch (event.key) {
						case 'ArrowDown': next = Math.min(last, index + 1); break
						case 'ArrowUp': next = Math.max(0, index - 1); break
						case 'Home': next = 0; break
						case 'End': next = last; break
						case 'Escape':
							event.preventDefault()
							event.stopPropagation()
							setOpen(false)
							return
						default: {
							if (event.key.length !== 1 || event.key === ' ' || event.ctrlKey || event.metaKey || event.altKey) return
							const time = performance.now()
							const prefix = time - search.current.time < 650 ? search.current.text : ''
							const text = prefix + event.key.toLocaleLowerCase()
							search.current = { text, time }
							next = options.findIndex(option => option.label.toLocaleLowerCase().startsWith(text))
						}
					}
					event.preventDefault()
					optionRefs.current[next]?.focus()
				}}>
				{options.map((option, index) => (
					<PopoverClose asChild key={option.value}>
						<Button ref={button => { optionRefs.current[index] = button }} type="button" variant="ghost" role="option"
							tabIndex={-1} aria-selected={index === selected} onClick={() => onChange(option.value)}
							className="editor-model-option h-8 w-full min-w-0 justify-between gap-2 rounded-full px-3 text-sm font-normal">
							<span className="truncate">{option.label}</span>
							{index === selected && <Check aria-hidden="true" className="shrink-0" />}
						</Button>
					</PopoverClose>
				))}
			</PopoverContent>
		</Popover>
	</div>
}
