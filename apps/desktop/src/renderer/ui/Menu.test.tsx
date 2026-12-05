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

  it('shows a setting on or off as a check item', () => {
    const select = vi.fn();
    const entries: MenuEntry[] = [
      { kind: 'checkbox', key: 'blur', label: 'Blur background', checked: true, select },
    ];
    render(<Menu options={{ label: 'Camera', entries, at: { x: 0, y: 0 }, close: vi.fn() }} />);
    const item = screen.getByRole('menuitemcheckbox', { name: 'Blur background' });
    expect(item.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(item);
    fireEvent.click(item);
    expect(select).toHaveBeenCalledOnce();
  });

  it('opens below an element', () => {
    const element = document.createElement('div');
    element.getBoundingClientRect = () => ({ left: 10, top: 20, bottom: 30 }) as DOMRect;
    expect(placementBelow(element)).toEqual({ x: 10, y: 30, above: 20 });
  });

  it('opens above its opener when there is no room below', () => {
    const entries: MenuEntry[] = [{ kind: 'item', key: 'a', label: 'A', select: vi.fn() }];
    const at = { x: 10, y: window.innerHeight - 10, above: window.innerHeight - 50 };
    const box = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 100, height: 120 } as DOMRect);
    render(<Menu options={{ label: 'Options', entries, at, close: vi.fn() }} />);
    const menu = screen.getByRole('menu');
    expect(menu.style.top).toBe(`${window.innerHeight - 170}px`);
    box.mockRestore();
  });
});
