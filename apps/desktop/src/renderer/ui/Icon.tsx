// Every icon in the app goes through this one wrapper, and every icon is a Lucide icon
// (lucide.dev, ISC), or one composed from Lucide's shapes with createLucideIcon, so all
// of them share one grid and one line weight. Its size is a token (--icon-*, tokens.css)
// in rem, so icons follow the text size and density, and it is drawn in the text colour
// around it. Without a size, the surroundings choose: 16px beside text, 20px where the
// icon is the whole control, such as an icon button (base.css). Icons are decorative:
// whatever shows one has its own accessible name, so the icon is hidden from assistive
// technology.

import type { LucideIcon } from 'lucide-react';

export type { LucideIcon };

export type IconSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface IconProps {
  readonly icon: LucideIcon;
  /** A size token; left out, the surroundings choose (base.css). */
  readonly size?: IconSize;
  readonly className?: string;
}

export function Icon({ icon: Glyph, size, className }: IconProps) {
  const classes = ['icon', size ? `icon--${size}` : undefined, className];
  return (
    <Glyph className={classes.filter(Boolean).join(' ')} aria-hidden="true" focusable="false" />
  );
}
