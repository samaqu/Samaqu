'use client'

import * as React from 'react'
import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cva, type VariantProps } from 'class-variance-authority'
import { HelpCircle } from 'lucide-react'

import { cn } from '@/lib/utils'

/*
 * Kartu persetujuan (setuju / tolak). Proyek ini belum punya token shadcn (--card, --primary, ...), jadi warna
 * dibaca dari variabel CSS `--ac-*` dengan nilai bawaan netral. Pemakai cukup mengisi variabel itu lewat `style`
 * (mis. halaman panel mengisinya dari tema panel) tanpa mengubah komponen.
 */

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:ring-3 focus-visible:ring-black/20 active:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: 'bg-[var(--ac-primary,#111)] text-[var(--ac-primary-fg,#fff)] hover:brightness-110',
        ghost: 'text-[var(--ac-muted-fg,#6b6b6b)] hover:bg-[var(--ac-muted,#f2f2f2)]',
      },
      size: {
        sm: 'h-7 gap-1 px-2.5 text-[0.8rem]',
      },
    },
    defaultVariants: { variant: 'default', size: 'sm' },
  },
)

function Button({
  className,
  variant = 'default',
  size = 'sm',
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return <ButtonPrimitive data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />
}

interface ApprovalOption {
  description?: string
  label: string
  value: string
}

interface ApprovalCardProps extends Omit<React.ComponentProps<'section'>, 'title'> {
  description?: string
  onDecision?: (value: string) => void
  options?: ApprovalOption[]
  status?: 'approved' | 'denied' | 'pending'
  title: React.ReactNode
  /** Isi tambahan di antara keterangan dan tombol (mis. pratinjau pesan, foto bukti). */
  children?: React.ReactNode
}

const defaultOptions: ApprovalOption[] = [
  { label: 'Approve', value: 'approve' },
  { label: 'Deny', value: 'deny' },
]

function ApprovalCard({
  className,
  children,
  description,
  onDecision,
  options = defaultOptions,
  status = 'pending',
  title,
  ...props
}: ApprovalCardProps) {
  return (
    <section
      data-slot="approval-card"
      className={cn(
        'rounded-[16px] border border-black/10 bg-[var(--ac-card,#fff)] p-5 font-sans text-sm font-[450] tracking-[-0.05px] text-[var(--ac-muted-fg,#6b6b6b)] shadow-sm transition-[opacity,translate] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] starting:translate-y-1 starting:opacity-0 motion-reduce:starting:translate-y-0',
        className,
      )}
      {...props}
    >
      <div className="flex gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--ac-muted,#f2f2f2)] text-[var(--ac-muted-fg,#6b6b6b)]">
          <HelpCircle size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-semibold text-[var(--ac-title,#111)]">{title}</h3>
            {status !== 'pending' && (
              <span className="rounded-full bg-[var(--ac-muted,#f2f2f2)] px-2 py-1 text-sm font-[450] capitalize transition-[opacity,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] starting:scale-95 starting:opacity-0 motion-reduce:starting:scale-100">
                {status}
              </span>
            )}
          </div>
          {description && <p className="mt-1 text-sm leading-6">{description}</p>}
        </div>
      </div>
      {children ? <div className="mt-3">{children}</div> : null}
      {status === 'pending' && (
        <div
          className={cn(
            'mt-4 gap-2',
            options.some((option) => option.description) ? 'grid sm:grid-cols-2' : 'flex flex-wrap justify-end',
          )}
        >
          {options.map((option, index) => (
            <Button
              className={cn(
                'border-0 px-3 text-sm font-[450] tracking-[-0.05px] shadow-none',
                option.description
                  ? 'h-auto min-h-9 justify-start rounded-[10px] py-2 text-left whitespace-normal'
                  : 'h-8 rounded-full',
              )}
              key={option.value}
              onClick={() => onDecision?.(option.value)}
              variant={index === 0 ? 'default' : 'ghost'}
            >
              <span>
                <span className="block">{option.label}</span>
                {option.description && <span className="mt-0.5 block text-sm font-[450] opacity-70">{option.description}</span>}
              </span>
            </Button>
          ))}
        </div>
      )}
    </section>
  )
}

export { ApprovalCard }
export type { ApprovalOption, ApprovalCardProps }
export default ApprovalCard
