import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { TbLoader2 as Loader2 } from 'react-icons/tb';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-bold tracking-[0.005em] transition-[color,background-color,border-color,box-shadow,transform] ease-standard duration-150 active:scale-[0.98] select-none disabled:pointer-events-none disabled:bg-surface-hover disabled:text-text-disabled disabled:border-transparent disabled:shadow-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-text-on-primary hover:bg-primary-hover active:bg-primary-active',
        secondary: 'bg-primary-soft text-primary-text hover:bg-primary-soft-hover',
        outline:
          'border border-border-strong bg-surface text-text shadow-xs hover:border-text-disabled hover:bg-surface-muted active:bg-surface-hover',
        ghost: 'text-text-secondary hover:bg-surface-hover hover:text-text',
        destructive: 'bg-danger-text text-text-on-primary hover:bg-danger-hover',
        /** Negative but not final (Reject): red text on a soft red fill. */
        'danger-outline':
          'border border-danger-border bg-danger-soft text-danger-text hover:border-danger-text hover:bg-danger-soft active:bg-danger-border',
        link: 'h-auto px-0 text-primary-text underline-offset-4 hover:underline',
      },
      size: {
        sm: 'h-9 px-3 text-label',
        md: 'h-11 px-4 text-sm',
        lg: 'h-12 px-6 text-base',
        icon: 'size-11',
        'icon-sm': 'size-9',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Shows a spinner, keeps the button width and blocks repeat clicks. */
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant, size, asChild = false, loading = false, disabled, children, ...props },
    ref,
  ) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {asChild ? (
          children
        ) : (
          <>
            {loading ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = 'Button';
