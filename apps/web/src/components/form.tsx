import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@comanda/ui/lib/utils';

/**
 * Peças de formulário sobre elementos NATIVOS (<label>, <input>, <button>): acessíveis
 * de graça, sem gerir foco nem ARIA à mão. Só aplicam os tokens do tema.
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
        // A dica fica FORA do <label>: senão entra no nome acessível do campo.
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

/** Região live: o leitor de ecrã anuncia o erro quando aparece. */
export function FormError({ message }: { message: string | null }) {
  return (
    <p role="alert" className="min-h-5 text-sm text-danger">
      {message}
    </p>
  );
}
