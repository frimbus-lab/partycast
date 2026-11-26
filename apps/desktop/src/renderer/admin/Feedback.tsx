// Feedback the administration views share: why the server refused a change.

/** Why the server refused a change, announced when it appears. */
export function FailureNote({ text }: { text: string | undefined }) {
  return text ? (
    <p className="field-error" role="alert">
      {text}
    </p>
  ) : null;
}
