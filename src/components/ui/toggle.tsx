import * as React from 'react'
import * as TogglePrimitive from '@radix-ui/react-toggle'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

const toggleVariants = cva(
	'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-[state=on]:bg-[var(--editor-control-active)] data-[state=on]:text-neutral-950 motion-reduce:transition-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
	{
		variants: {
			variant: {
				default: 'bg-[var(--editor-control-muted)] text-neutral-200 hover:bg-neutral-700',
				outline: 'border border-neutral-700 bg-[var(--editor-control-track)] text-neutral-200 hover:bg-neutral-700',
				ghost: cn(
					'text-neutral-300 hover:bg-white/10 hover:text-neutral-50',
				),
			},
			size: {
				default: 'h-9 px-4 py-2',
				sm: 'h-8 rounded-full px-3 text-sm',
				lg: 'h-10 rounded-full px-8',
				icon: 'h-9 w-9',
			},
		},
		defaultVariants: {
			variant: 'ghost',
			size: 'icon',
		},
	}
)

export interface ToggleProps
	extends React.ComponentPropsWithoutRef<typeof TogglePrimitive.Root>, VariantProps<typeof toggleVariants> {}

const Toggle = React.forwardRef<React.ElementRef<typeof TogglePrimitive.Root>, ToggleProps>(
	({ className, variant, size, ...props }, ref) => (
		<TogglePrimitive.Root ref={ref} className={cn(toggleVariants({ variant, size, className }))} {...props} />
	)
)
Toggle.displayName = TogglePrimitive.Root.displayName

export { Toggle, toggleVariants }
