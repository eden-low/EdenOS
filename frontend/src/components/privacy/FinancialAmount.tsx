import { Fragment } from 'react'
import { formatMoney, formatMoneyExact } from '../../lib/format'
import { useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import { cn } from '../../lib/utils'

export function FinancialAmount({ amountSen, className, label, exact = false, prefix = '', interactive = true, wrapGroups = false }: { amountSen: number; className?: string; label?: string; exact?: boolean; prefix?: string; interactive?: boolean; wrapGroups?: boolean }) {
  const privacy = useCapturePrivacy()
  if (!privacy.concealed) {
    const amount = exact ? formatMoneyExact(amountSen) : formatMoney(amountSen)
    if (!wrapGroups) return <span className={className}>{prefix}{amount}</span>
    const groups = amount.split(',')
    return <span className={className}>{prefix}{groups.map((group, index) => <Fragment key={index}>{group}{index < groups.length - 1 && <>,<wbr /></>}</Fragment>)}</span>
  }
  if (!interactive) return <span className={cn('tracking-[0.08em]', className)}>{prefix}RM ••••</span>
  return <button type="button" aria-label={label ?? 'Unlock financial value'} onClick={privacy.requestUnlock} className={cn('rounded-md text-left tracking-[0.08em] outline-none focus-visible:ring-3 focus-visible:ring-[var(--focus)]', className)}>{prefix}RM ••••</button>
}
