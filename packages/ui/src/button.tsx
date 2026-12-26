import * as React from 'react'
import { cn } from './cn'

export type ButtonVariant = 'primary' | 'secondary' | 'whatsapp' | 'ghost' | 'danger' | 'link'
export type ButtonSize = 'sm' | 'md' | 'lg'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  asChild?: boolean
}

const variantStyles: Record<ButtonVariant, string> = {
  primary:
    'bg-brand-primary text-brand-cream hover:bg-brand-dark active:scale-95',
  secondary:
    'border border-brand-primary text-brand-primary hover:bg-brand-primary hover:text-brand-cream active:scale-95',
  whatsapp:
    'bg-[#25D366] text-white hover:bg-[#1ebe5d] active:scale-95',
  ghost:
    'text-brand-primary hover:bg-brand-cream/50 active:scale-95',
  danger:
    'bg-red-600 text-white hover:bg-red-700 active:scale-95',
  link:
    'text-brand-primary underline-offset-2 hover:underline !px-0 !py-0',
}

const BASE = 'inline-flex items-center justify-center gap-2 rounded-full font-brand font-medium transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary/50 disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100'

/**
 * E29 · HU-532 · Clases del botón para usarlas en enlaces (`<Link className={buttonClass('primary', 'sm')}>`),
 * así botones y enlaces-acción se ven igual en panel y consola.
 */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'sm', className?: string): string {
  return cn(BASE, variantStyles[variant], sizeStyles[size], className)
}

const sizeStyles: Record<ButtonSize, string> = {
  sm: 'px-4 py-2 text-sm',
  md: 'px-8 py-3 text-base',
  lg: 'px-10 py-4 text-lg',
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      className,
      children,
      disabled,
      ...props
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          'inline-flex items-center justify-center gap-2 rounded-full font-brand font-medium',
          'transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary/50',
          'disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100',
          variantStyles[variant],
          sizeStyles[size],
          className
        )}
        {...props}
      >
        {loading && (
          <svg
            className="h-4 w-4 animate-spin"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
        )}
        {children}
      </button>
    )
  }
)
Button.displayName = 'Button'
