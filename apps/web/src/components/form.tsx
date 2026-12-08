import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@comanda/ui/lib/utils';

/**
 * Form pieces built on NATIVE elements (<label>, <input>, <button>): accessible for free,
 * without managing focus or ARIA by hand. They only apply the theme tokens.
 */
export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: ReactNode } & ComponentProps<'input'>) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        {...input}
        id={id}
        // The hint stays OUTSIDE the <label>: otherwise it enters the field's accessible name.
        aria-describedby={hint ? hintId : undefined}
        className={cn(
          'rounded-md border border-input bg-background px-3 py-2 text-base',
          input.className,
        )}
      />
      {hint && (
        <span id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </span>
      )}
    </div>
  );
}

export function SubmitButton({ children, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="submit"
      {...props}
      className={cn(
        'rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50',
        props.className,
      )}
    >
      {children}
    </button>
  );
}

/** Live region: the screen reader announces the error when it appears. */
export function FormError({ message }: { message: string | null }) {
  return (
    <p role="alert" className="min-h-5 text-sm text-danger">
      {message}
    </p>
  );
}
