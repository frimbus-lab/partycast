import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Menu, type MenuEntry, placementBelow } from './Menu';

describe('the menu', () => {
  it('shows items, radio items, headings and separators, and chooses with Shift', () => {
    const chosen = vi.fn();
    const close = vi.fn();
    const entries: MenuEntry[] = [
      { kind: 'heading', key: 'h', label: 'Level' },
      { kind: 'radio', key: 'a', label: 'All', checked: false, select: chosen },
      { kind: 'radio', key: 'b', label: 'Some', checked: true, select: chosen },
      { kind: 'separator', key: 's' },
      { kind: 'item', key: 'c', label: 'Clear', danger: true, select: chosen },
    ];
    render(<Menu options={{ label: 'Options', entries, at: { x: 5, y: 6 }, close }} />);
    const menu = screen.getByRole('menu', { name: 'Options' });
    expect(menu.style.left).toBe('5px');
    const radios = within(menu).getAllByRole('menuitemradio');
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(within(menu).getByRole('separator')).toBeDefined();
    expect(document.activeElement).toBe(radios[0]);
    fireEvent.keyDown(radios[0] as HTMLElement, { key: 'End' });
    expect(document.activeElement?.textContent).toBe('Clear');
    fireEvent.keyDown(menu, { key: 'x' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear' }), { shiftKey: true });
    expect(close).toHaveBeenCalledWith(true);
    expect(chosen).toHaveBeenCalledWith({ shiftKey: true });
  });

  it('opens below an element', () => {
    const element = document.createElement('div');
    element.getBoundingClientRect = () => ({ left: 10, bottom: 30 }) as DOMRect;
    expect(placementBelow(element)).toEqual({ x: 10, y: 30 });
  });
});
