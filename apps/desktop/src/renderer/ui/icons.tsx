// Small line icons for buttons, drawn in the button's text colour on a 16-unit grid.
// They are decorative: every button that shows one has its own accessible name.

import type { ReactNode } from 'react';

export function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function ReplyIcon() {
  return (
    <Icon>
      <path d="M6.5 3.5 2.5 7.5l4 4M3 7.5h6.5a4 4 0 0 1 4 4v1" />
    </Icon>
  );
}

export function EditIcon() {
  return (
    <Icon>
      <path d="M10.5 2.5l3 3-8 8H2.5v-3zM9 4l3 3" />
    </Icon>
  );
}

export function DeleteIcon() {
  return (
    <Icon>
      <path d="M2.5 4.5h11M6.5 4.5V3h3v1.5M4 4.5l.7 9h6.6l.7-9M6.75 7v4M9.25 7v4" />
    </Icon>
  );
}

export function MoreIcon() {
  return (
    <Icon>
      <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" strokeWidth="2.5" />
    </Icon>
  );
}

/** An at sign: a reply that mentions its author. */
export function PingIcon() {
  return (
    <Icon>
      <path d="M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zm0 0v1a1.75 1.75 0 0 0 3.5 0V8A6 6 0 1 0 11 13.2" />
    </Icon>
  );
}

/** The at sign struck through: a reply that does not mention its author. */
export function NoPingIcon() {
  return (
    <Icon>
      <path d="M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zm0 0v1a1.75 1.75 0 0 0 3.5 0V8A6 6 0 1 0 11 13.2M2 2l12 12" />
    </Icon>
  );
}

export function CloseIcon() {
  return (
    <Icon>
      <path d="M4 4l8 8M12 4l-8 8" />
    </Icon>
  );
}

export function ReactIcon() {
  return (
    <Icon>
      <path d="M13.5 7.5A5.5 5.5 0 1 1 8.5 2.53M5.75 9.75a2.75 2.75 0 0 0 4.5 0M6 6.5h.01M9.5 6.5h.01M12.5 1.5v4M10.5 3.5h4" />
    </Icon>
  );
}

export function MutedIcon() {
  return (
    <Icon>
      <path d="M4 11.5V7a4 4 0 0 1 6.5-3.1M12 7v4.5l1.5 1.5H5M6.5 13.5a1.5 1.5 0 0 0 3 0M2 2l12 12" />
    </Icon>
  );
}

/** A plus: something to add, such as a channel. */
export function PlusIcon() {
  return (
    <Icon>
      <path d="M8 3v10M3 8h10" />
    </Icon>
  );
}

/** A chevron pointing down: a menu opens below. */
export function ChevronDownIcon() {
  return (
    <Icon>
      <path d="m4 6 4 4 4-4" />
    </Icon>
  );
}
