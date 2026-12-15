// Revoke, at the end of a row of an administration list. Its label says what it revokes,
// since every row's button reads the same.

import type { ReactNode } from 'react';

import { Button } from '../ui/buttons';

export interface RevokeButtonProps {
  /** The accessible name, naming the row. */
  readonly label: string;
  onClick(): void;
  readonly children: ReactNode;
}

export function RevokeButton({ label, onClick, children }: RevokeButtonProps) {
  return (
    <Button
      variant="danger"
      small
      className="admin-list__revoke"
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
