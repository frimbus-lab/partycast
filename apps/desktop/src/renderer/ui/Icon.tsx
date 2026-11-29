// Every icon in the app goes through this one wrapper: a Lucide icon (lucide.dev, ISC), or
// a line drawing of its own on a 16-unit grid for the few Lucide lacks. Its size is a
// token (--icon-*, tokens.css) in rem, so icons follow the text size and density, and it
// is drawn in the text colour around it. Icons are decorative: whatever shows one has
// its own accessible name, so the icon is hidden from assistive technology.

import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export type { LucideIcon };

export type IconSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface IconBase {
  /** A size token; `md` (1rem) by default. */
  readonly size?: IconSize;
  readonly className?: string;
}

/** A Lucide icon, or a drawing's paths on a 16-unit grid. */
export type IconProps = IconBase &
  (
    | { readonly icon: LucideIcon; readonly children?: never }
    | { readonly icon?: never; readonly children: ReactNode }
  );

function classes(kind: string, { size = 'md', className }: IconBase): string {
  return ['icon', kind, `icon--${size}`, className].filter(Boolean).join(' ');
}

export function Icon(props: IconProps) {
  const { icon: Glyph } = props;
  if (Glyph) {
    return (
      <Glyph className={classes('icon--lucide', props)} aria-hidden="true" focusable="false" />
    );
  }
  return (
    <svg
      className={classes('icon--drawn', props)}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {props.children}
    </svg>
  );
}
