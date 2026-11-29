// What shows where content is not there yet: skeleton rows while it loads, and a calm
// empty state when there is none. A skeleton is announced once, as its label, through
// a status region; its shapes are decoration.

import type { ReactNode } from 'react';

import { Icon, type LucideIcon } from './Icon';

/** The shape of a loading row: a message, a member, or a line of a list. */
export type SkeletonKind = 'message' | 'member' | 'row';

/** Line widths, in percent, so the rows look like content rather than a grid. */
const WIDTHS = [72, 54, 86, 62, 78, 46, 68, 58] as const;

export interface SkeletonProps {
  readonly kind: SkeletonKind;
  /** What is loading, for screen readers: "Loading messages…". */
  readonly label: string;
  readonly count?: number;
}

export function Skeleton({ kind, label, count = 4 }: SkeletonProps) {
  const rows = Array.from({ length: count }, (_, index) => WIDTHS[index % WIDTHS.length] ?? 60);
  return (
    <div role="status" aria-busy="true" className={`skeleton skeleton--${kind}`}>
      <span className="visually-hidden">{label}</span>
      {rows.map((width, index) => (
        // The rows never move or change; their place is their identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of decorative rows
        <div key={index} className="skeleton__row" aria-hidden="true">
          {kind === 'row' ? null : <span className="skeleton__block skeleton__avatar" />}
          <span className="skeleton__lines">
            {kind === 'message' ? <span className="skeleton__block skeleton__name" /> : null}
            <span className="skeleton__block skeleton__line" style={{ width: `${width}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

export interface EmptyStateProps {
  readonly icon: LucideIcon;
  readonly title: string;
  /** A sentence or two, and any action, under the title. */
  readonly children?: ReactNode;
}

export function EmptyState({ icon, title, children }: EmptyStateProps) {
  return (
    <div className="empty-state">
      <span className="empty-state__icon">
        <Icon icon={icon} size="lg" />
      </span>
      <p className="empty-state__title">{title}</p>
      {children ? <div className="empty-state__body">{children}</div> : null}
    </div>
  );
}
