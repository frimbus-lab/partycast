// Where focus goes when a dialog closes and what had focus before it is gone too, and
// Escape in a menu open inside a dialog (issue #70).

import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Dialog } from './Dialog';
import { Menu } from './Menu';

/** A row with a button that asks a question, which goes with the row on Remove. */
function Row() {
  const [shown, setShown] = useState(true);
  const [asking, setAsking] = useState(false);
  if (!shown) {
    return null;
  }
  return (
    <div>
      <button type="button" onClick={() => setAsking(true)}>
        Ask
      </button>
      {asking ? (
        <Dialog options={{ label: 'Question', alert: true, close: () => setAsking(false) }}>
          <button type="button" onClick={() => setShown(false)}>
            Remove
          </button>
        </Dialog>
      ) : null}
    </div>
  );
}

async function ask() {
  const opener = screen.getByRole('button', { name: 'Ask' });
  act(() => opener.focus());
  fireEvent.click(opener);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  });
  expect(screen.queryByRole('alertdialog')).toBeNull();
}

describe('focus once a dialog and its opener are both gone', () => {
  it('goes to the first control Tab reaches in the dialog below', async () => {
    render(
      <Dialog options={{ label: 'Settings', close: vi.fn(), bare: true }}>
        <button type="button" tabIndex={-1}>
          Skipped
        </button>
        <button type="button">Reached</button>
        <Row />
      </Dialog>,
    );
    await ask();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reached' }));
  });

  it('stays where the page put it when no dialog is left', async () => {
    render(<Row />);
    await ask();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('a menu open inside a dialog', () => {
  it('closes alone on Escape, and the dialog stays', () => {
    const closeDialog = vi.fn();
    const closeMenu = vi.fn();
    render(
      <Dialog options={{ label: 'Settings', close: closeDialog }}>
        <Menu
          options={{
            label: 'Options',
            entries: [{ kind: 'item', key: 'a', label: 'Do', select: vi.fn() }],
            at: { x: 0, y: 0 },
            close: closeMenu,
          }}
        />
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Do' }), { key: 'Escape' });
    expect(closeMenu).toHaveBeenCalledWith(true);
    expect(closeDialog).not.toHaveBeenCalled();
  });
});
