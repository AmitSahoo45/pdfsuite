import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

type Look = 'primary' | 'secondary' | 'quiet' | 'danger';

const LOOKS: Record<Look, string> = {
    // Contrast themes take the background away and draw the border instead.
    primary: 'border-2 border-transparent bg-action text-on-action hover:bg-action-hover disabled:bg-rule disabled:text-ink-faint',
    secondary: 'bg-sheet text-ink border-2 border-rule-strong hover:border-ink disabled:text-ink-faint disabled:border-rule',
    quiet: 'text-ink hover:bg-rule/60 disabled:text-ink-faint',
    danger: 'text-danger hover:bg-danger-soft',
};

export const buttonClass = (look: Look = 'primary', size: 'sm' | 'md' | 'lg' = 'md'): string => cn(
    'inline-flex items-center justify-center gap-2 rounded-md font-semibold transition-colors',
    size === 'sm' ? 'min-h-9 px-3 text-[0.95rem] pointer-coarse:min-h-11' : size === 'md' ? 'min-h-11 px-5' : 'min-h-14 px-7 text-lg',
    LOOKS[look],
);

const Button = ({ look = 'primary', size = 'md', className, type = 'button', ...props }: ComponentProps<'button'> & { look?: Look; size?: 'sm' | 'md' | 'lg' }) => (
    <button type={type} className={cn(buttonClass(look, size), className)} {...props} />
);

export default Button;
