/**
 * E29 · HU-532 · Estado vacío uniforme para los listados del panel: icono, qué
 * es la sección, por qué está vacía y la acción principal. Con filtros activos
 * se usa `variant="filtered"` (sin invitar a crear).
 */
import * as React from 'react'
import { Icon, type IconName } from './icon'
import { cn } from './cn'

export interface EmptyListProps {
  icon?: IconName
  title: React.ReactNode
  description?: React.ReactNode
  /** Acción principal (p. ej. un <Link className={buttonClass()}>). */
  action?: React.ReactNode
  variant?: 'empty' | 'filtered'
  className?: string
}

export function EmptyList({ icon = 'inbox', title, description, action, variant = 'empty', className }: EmptyListProps) {
  return (
    <div role="status" className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <span aria-hidden className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-brand-primary/5 text-brand-primary/60">
        <Icon name={variant === 'filtered' ? 'search' : icon} size={20} />
      </span>
      <p className="font-brand text-sm font-semibold text-brand-primary">{title}</p>
      {description ? <p className="mt-1 max-w-sm font-brand text-xs text-brand-primary/55">{description}</p> : null}
      {action && variant === 'empty' ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}
