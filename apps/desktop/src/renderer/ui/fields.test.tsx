import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ErrorNote, Field, FieldError } from './fields';

/** The text of each element `control` is described by, in order. */
function descriptions(control: HTMLElement): (string | null | undefined)[] {
  const ids = control.getAttribute('aria-describedby')?.split(' ') ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent);
}

describe('the field', () => {
  it('labels its control and puts nothing else around it', () => {
    const { container } = render(
      <Field id="language" label="Language">
        <select id="language" />
      </Field>,
    );
    const control = screen.getByRole('combobox', { name: 'Language' });
    expect(container.querySelector('label')?.className).toBe('field-label');
    expect([...container.children].map((child) => child.tagName)).toEqual(['LABEL', 'SELECT']);
    expect(control.hasAttribute('aria-describedby')).toBe(false);
  });

  it('describes its control by its hint', () => {
    const { container } = render(
      <Field id="name" label="Name" hint="Shown to everyone">
        {(describedBy) => <input id="name" aria-describedby={describedBy} />}
      </Field>,
    );
    expect(descriptions(screen.getByRole('textbox', { name: 'Name' }))).toEqual([
      'Shown to everyone',
    ]);
    expect(container.querySelector('.field-hint')?.tagName).toBe('P');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('announces its error, between the control and the hint, and describes by it first', () => {
    const { container } = render(
      <Field id="name" label="Name" hint="Shown to everyone" error="Too long">
        {(describedBy) => <input id="name" aria-describedby={describedBy} />}
      </Field>,
    );
    expect(descriptions(screen.getByRole('textbox', { name: 'Name' }))).toEqual([
      'Too long',
      'Shown to everyone',
    ]);
    expect(screen.getByRole('alert').className).toBe('field-error');
    expect([...container.children].map((child) => child.className)).toEqual([
      'field-label',
      '',
      'field-error',
      'field-hint',
    ]);
  });

  it('describes by the error alone when there is no hint', () => {
    render(
      <Field id="emoji" label="Emoji" error="Not an emoji">
        {(describedBy) => <input id="emoji" aria-describedby={describedBy} />}
      </Field>,
    );
    expect(descriptions(screen.getByRole('textbox', { name: 'Emoji' }))).toEqual(['Not an emoji']);
  });
});

describe('the field error', () => {
  it('is announced when it appears, and is nothing without a text', () => {
    const { container, rerender } = render(<FieldError text={undefined} />);
    expect(container.childElementCount).toBe(0);
    rerender(<FieldError id="why" text="Could not save" />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Could not save');
    expect(alert.className).toBe('field-error');
    expect(alert.id).toBe('why');
  });
});

describe('the error note', () => {
  it('is an announced note, with a class of its owner after its own', () => {
    render(
      <>
        <ErrorNote>Could not load</ErrorNote>
        <ErrorNote className="sidebar__notice">Could not leave</ErrorNote>
      </>,
    );
    const [plain, owned] = screen.getAllByRole('alert');
    expect(plain?.tagName).toBe('P');
    expect(plain?.className).toBe('note note--error');
    expect(owned?.className).toBe('note note--error sidebar__notice');
  });
});
