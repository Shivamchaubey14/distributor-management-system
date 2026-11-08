import {
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from '@/lib/utils';

const fieldBase =
  'w-full rounded-md border border-border-input bg-surface px-3 text-sm text-text placeholder:text-text-muted transition-colors hover:border-text-muted focus-visible:outline-none focus-visible:border-primary focus-visible:shadow-focus-input disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-text-disabled aria-[invalid=true]:border-danger-text aria-[invalid=true]:focus-visible:ring-danger/25';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Fixed text inside the field before the value, e.g. "+91". */
  leading?: ReactNode;
  /** A control inside the field after the value, e.g. a show-password button. */
  trailing?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, leading, trailing, ...props }, ref) => {
    if (!leading && !trailing) {
      return <input ref={ref} className={cn(fieldBase, 'h-11', className)} {...props} />;
    }
    return (
      <div className="relative flex items-center">
        {leading ? (
          <span className="pointer-events-none absolute left-3 text-sm text-text-muted tabular">
            {leading}
          </span>
        ) : null}
        <input
          ref={ref}
          className={cn(fieldBase, 'h-11', leading && 'pl-12', trailing && 'pr-11', className)}
          {...props}
        />
        {trailing ? <span className="absolute right-1 flex items-center">{trailing}</span> : null}
      </div>
    );
  },
);
Input.displayName = 'Input';

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(fieldBase, 'min-h-24 py-2.5', className)} {...props} />
));
Textarea.displayName = 'Textarea';
