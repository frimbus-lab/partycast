import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Dialog } from './Dialog';

function Harness({ close, empty = false }: { close: () => void; empty?: boolean }) {
  const [open, setOpen] = useState(false);
  const shut = () => {
    close();
    setOpen(false);
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open ? (
        <Dialog options={{ label: 'Question', close: shut }}>
          {empty ? <p>Nothing to press</p> : null}
          {empty ? null : (
            <>
              <button type="button">First</button>
              <button type="button" data-autofocus>
                Second
              </button>
              <button type="button">Last</button>
            </>
          )}
        </Dialog>
      ) : null}
    </>
  );
}

describe('the dialog', () => {
  it('takes focus, keeps Tab inside, and gives focus back when it closes', () => {
    const close = vi.fn();
    render(<Harness close={close} />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Question' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement?.textContent).toBe('Second');
    // The × comes last, after the dialog's own content.
    const x = screen.getByRole('button', { name: 'Close' });
    x.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement?.textContent).toBe('First');
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(x);
    // Leaving the × hides its tooltip, which would otherwise take the next Escape.
    act(() => screen.getByRole('button', { name: 'Second' }).focus());
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement?.textContent).toBe('Second');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes from its ×, which a picker leaves out', () => {
    const close = vi.fn();
    const { rerender } = render(
      <Dialog options={{ label: 'Question', close }}>
        <p>Text</p>
      </Dialog>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalledOnce();
    rerender(
      <Dialog options={{ label: 'Question', close, bare: true }}>
        <p>Text</p>
      </Dialog>,
    );
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('closes on a click outside it, not inside', () => {
    const close = vi.fn();
    render(<Harness close={close} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.mouseDown(screen.getByRole('button', { name: 'First' }));
    expect(close).not.toHaveBeenCalled();
    fireEvent.mouseDown(document.body);
    expect(close).toHaveBeenCalledOnce();
  });

  it('holds Tab when nothing inside can take focus', () => {
    render(<Harness close={vi.fn()} empty />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = screen.getByRole('dialog');
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    dialog.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('lets a dialog opened from another answer Escape and outside clicks alone', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <Dialog options={{ label: 'Settings', close: outer }}>
        <button type="button">Outside the question</button>
        <Dialog options={{ label: 'Sure?', close: inner, alert: true }}>
          <button type="button">Cancel</button>
        </Dialog>
      </Dialog>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside the question' }));
    expect([outer.mock.calls.length, inner.mock.calls.length]).toEqual([0, 2]);
  });
});

describe('the sheet', () => {
  it('is the same modal dialog, along the window’s end', () => {
    render(
      <Dialog options={{ label: 'Appearance', sheet: true, className: 'mine', close: vi.fn() }}>
        <button type="button">Theme</button>
      </Dialog>,
    );
    const sheet = screen.getByRole('dialog', { name: 'Appearance' });
    expect(sheet.className).toBe('dialog dialog--sheet mine');
    expect(sheet.parentElement?.className).toBe('overlay overlay--sheet');
  });
});
