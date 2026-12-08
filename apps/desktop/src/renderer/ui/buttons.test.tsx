import { act, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Button, IconButton, TextButton } from './buttons';
import { DialogButtons, DialogTitle } from './Dialog';
import { CloseIcon } from './icons';
import { TOOLTIP_DELAY } from './Tooltip';

afterEach(() => {
  vi.useRealTimers();
});

/** Rests the pointer on `control` until its tooltip shows. */
function hover(control: HTMLElement): HTMLElement {
  fireEvent.mouseEnter(control);
  act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
  return screen.getByRole('tooltip');
}

describe('the button', () => {
  it('is a plain button that submits nothing unless it says so', () => {
    render(<Button>Retry</Button>);
    const button = screen.getByRole('button', { name: 'Retry' });
    expect(button.className).toBe('button');
    expect(button.getAttribute('type')).toBe('button');
  });

  it('takes its look, its size and a class of its owner, in that order', () => {
    render(
      <>
        <Button variant="primary">Save</Button>
        <Button variant="quiet" small>
          Cancel
        </Button>
        <Button variant="danger" small className="admin-list__revoke">
          Revoke
        </Button>
        <Button small>Choose</Button>
      </>,
    );
    const classOf = (name: string) => screen.getByRole('button', { name }).className;
    expect(classOf('Save')).toBe('button button--primary');
    expect(classOf('Cancel')).toBe('button button--small button--quiet');
    expect(classOf('Revoke')).toBe('button button--small button--danger admin-list__revoke');
    expect(classOf('Choose')).toBe('button button--small');
  });

  it('passes every other prop to the native button, its ref too', () => {
    const ref = createRef<HTMLButtonElement>();
    const click = vi.fn();
    render(
      <Button ref={ref} type="submit" disabled aria-pressed={true} data-autofocus onClick={click}>
        Send
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Send' });
    expect(ref.current).toBe(button);
    expect(button.getAttribute('type')).toBe('submit');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.hasAttribute('data-autofocus')).toBe(true);
    fireEvent.click(button);
    expect(click).not.toHaveBeenCalled();
  });
});

describe('the text button', () => {
  it('is a button inside a sentence', () => {
    const click = vi.fn();
    render(
      <>
        <TextButton onClick={click}>Retry</TextButton>
        <TextButton className="extra">Dismiss</TextButton>
      </>,
    );
    const button = screen.getByRole('button', { name: 'Retry' });
    expect(button.className).toBe('text-button');
    expect(button.getAttribute('type')).toBe('button');
    fireEvent.click(button);
    expect(click).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Dismiss' }).className).toBe('text-button extra');
  });
});

describe('the icon button', () => {
  it('is named by its label, which its tooltip says without describing it again', () => {
    vi.useFakeTimers();
    render(
      <IconButton label="Close" className="dialog__close">
        <CloseIcon />
      </IconButton>,
    );
    const button = screen.getByRole('button', { name: 'Close' });
    expect(button.className).toBe('icon-button dialog__close');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.hasAttribute('aria-describedby')).toBe(false);
    expect(button.parentElement?.className).toBe('tooltip-anchor');
    expect(hover(button).textContent).toBe('Close');
  });

  it('is described by a tooltip that says more than its name', () => {
    vi.useFakeTimers();
    const click = vi.fn();
    render(
      <IconButton label="Mute" tip="Unmute" side="bottom" small aria-pressed={true} onClick={click}>
        <CloseIcon />
      </IconButton>,
    );
    const button = screen.getByRole('button', { name: 'Mute' });
    expect(button.className).toBe('icon-button icon-button--small');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    const described = button.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(described)?.textContent).toBe('Unmute');
    fireEvent.click(button);
    expect(click).toHaveBeenCalledOnce();
    expect(hover(button).className).toContain('tooltip--bottom');
  });
});

describe('the parts of a dialog', () => {
  it('has a heading and a row of buttons at its foot', () => {
    render(
      <>
        <DialogTitle>Delete the channel?</DialogTitle>
        <DialogButtons>
          <Button variant="quiet">Cancel</Button>
        </DialogButtons>
      </>,
    );
    const title = screen.getByRole('heading', { level: 2, name: 'Delete the channel?' });
    expect(title.className).toBe('dialog__title');
    const row = screen.getByRole('button', { name: 'Cancel' }).parentElement;
    expect(row?.tagName).toBe('DIV');
    expect(row?.className).toBe('button-row dialog__buttons');
  });
});
