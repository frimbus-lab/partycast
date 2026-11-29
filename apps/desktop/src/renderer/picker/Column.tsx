// A column of the share picker: its heading, a hint beneath, and what it offers.

import { type ReactNode, useId } from 'react';

export interface ColumnText {
  readonly title: string;
  readonly hint: string;
}

/** The column, with its heading's id given to `children` so a group can be named by it. */
export function Column(props: {
  text: ColumnText;
  wide?: boolean;
  children: (titleId: string) => ReactNode;
}) {
  const titleId = useId();
  const className = `picker__column${props.wide ? ' picker__column--sources' : ''}`;
  return (
    <section className={className} aria-labelledby={titleId}>
      <h2 id={titleId} className="picker__heading">
        {props.text.title}
      </h2>
      <p className="picker__hint">{props.text.hint}</p>
      {props.children(titleId)}
    </section>
  );
}
