// The app's buttons. Each is the native button underneath and takes its props; base.css
// draws it. A button is `type="button"` unless it says it submits its form.
//
// - Button: a labelled action, in one of the looks of `.button`.
// - TextButton: an action inside a sentence, such as Retry in a note.
// - IconButton: an icon alone, named for assistive technology and with a tooltip.

import type { ButtonHTMLAttributes, Ref } from 'react';

import { type Side, Tooltip } from './Tooltip';

type NativeProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  readonly ref?: Ref<HTMLButtonElement>;
};

const classes = (...names: readonly (string | false | undefined)[]) =>
  names.filter(Boolean).join(' ');

export interface ButtonProps extends NativeProps {
  /** Left out, the plain look. */
  readonly variant?: 'primary' | 'quiet' | 'danger' | undefined;
  readonly small?: boolean;
}

export function Button({ variant, small, className, type = 'button', ...props }: ButtonProps) {
  const look = classes('button', small && 'button--small', variant && `button--${variant}`);
  return <button type={type} className={classes(look, className)} {...props} />;
}

export function TextButton({ className, type = 'button', ...props }: NativeProps) {
  return <button type={type} className={classes('text-button', className)} {...props} />;
}

export interface IconButtonProps extends Omit<NativeProps, 'aria-label'> {
  /** The button's accessible name, which the tooltip says too. */
  readonly label: string;
  /** What the tooltip says instead, when it says more than the name. */
  readonly tip?: string;
  /** Where the tooltip shows, if there is room: above the button by default. */
  readonly side?: Side;
  readonly small?: boolean;
}

export function IconButton(props: IconButtonProps) {
  const { label, tip = label, side = 'top', small, className, type = 'button', ...rest } = props;
  const look = classes('icon-button', small && 'icon-button--small', className);
  return (
    <Tooltip content={tip} side={side}>
      <button type={type} className={look} aria-label={label} {...rest} />
    </Tooltip>
  );
}
