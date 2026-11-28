import * as React from "react"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"

import { cn } from "@/lib/utils"

const TooltipProvider = TooltipPrimitive.Provider

const Tooltip = TooltipPrimitive.Root

const TooltipTrigger = TooltipPrimitive.Trigger
const TooltipPortal = TooltipPrimitive.Portal

const TooltipContent = React.forwardRef<
	React.ElementRef<typeof TooltipPrimitive.Content>,
	React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 7, side = "bottom", ...props }, ref) => (
	<TooltipPrimitive.Content
		ref={ref}
		sideOffset={sideOffset}
		side={side}
		collisionPadding={8}
		className={cn(
			"z-50 overflow-hidden editor-glass-tooltip editor-tooltip-surface",
			className
		)}
		{...props}
	/>
))
TooltipContent.displayName = TooltipPrimitive.Content.displayName

function GlassTooltip({ label, children, disabled = false }: { label: string; children: React.ReactElement; disabled?: boolean }) {
	const [dialog, setDialog] = React.useState<HTMLDialogElement | null>(null)
	const setTrigger = React.useCallback((node: HTMLButtonElement | null) => {
		setDialog(node?.closest("dialog") ?? null)
	}, [])
	return (
		<TooltipProvider delayDuration={300}>
			<Tooltip open={disabled ? false : undefined}>
				<TooltipTrigger asChild ref={setTrigger}>{children}</TooltipTrigger>
				<TooltipPortal container={dialog}>
					<TooltipContent sideOffset={7}>{label}</TooltipContent>
				</TooltipPortal>
			</Tooltip>
		</TooltipProvider>
	)
}

export { GlassTooltip, Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, TooltipPortal }


