// Why the last change in a settings section did not happen, announced when it appears.

export function FieldError({ text }: { text: string }) {
  return (
    <p className="field-error" role="alert">
      {text}
    </p>
  );
}
