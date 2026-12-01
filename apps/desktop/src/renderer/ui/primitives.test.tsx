import { fireEvent, render, screen } from '@testing-library/react';
import { Hash, Users } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import { Select, Slider, Switch, sliderFill } from './controls';
import { DropdownMenu } from './DropdownMenu';
import { Icon } from './Icon';
import { GearIcon, NoPingIcon } from './icons';
import { EmptyState, Skeleton } from './placeholders';

describe('the icon', () => {
  it('draws a Lucide icon at a size token, hidden from assistive technology', () => {
    const { container } = render(<Icon icon={Users} size="lg" className="extra" />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('class')).toContain('icon icon--lg extra');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });

  it('leaves the size to its surroundings when none is asked for', () => {
    const { container } = render(<Icon icon={Users} />);
    const classes = container.querySelector('svg')?.classList;
    expect(classes?.contains('icon')).toBe(true);
    expect([...(classes ?? [])].some((name) => name.startsWith('icon--'))).toBe(false);
  });

  it('composes the icons Lucide lacks on its own 24-unit grid', () => {
    const { container } = render(<NoPingIcon />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg?.querySelectorAll('path, circle')).toHaveLength(3);
  });

  it('names each icon of the app, sized when asked', () => {
    const { container } = render(<GearIcon size="sm" />);
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('icon--sm');
  });
});

describe('the switch', () => {
  it('is a checkbox with the switch role, keeping its label', () => {
    const change = vi.fn();
    render(
      <Switch aria-label="Keep running" checked={false} onChange={change} className="extra" />,
    );
    const toggle = screen.getByRole('switch', { name: 'Keep running' });
    expect(toggle.className).toBe('switch extra');
    expect(toggle.getAttribute('aria-checked')).toBeNull();
    expect((toggle as HTMLInputElement).checked).toBe(false);
    fireEvent.click(toggle);
    expect(change).toHaveBeenCalled();
  });
});

describe('the select', () => {
  it('is the native select, themed', () => {
    render(
      <Select aria-label="Language" defaultValue="en">
        <option value="en">English</option>
        <option value="pt-BR">Português</option>
      </Select>,
    );
    const select = screen.getByRole('combobox', { name: 'Language' });
    expect(select.className).toBe('select select--themed');
  });
});

describe('the slider', () => {
  it('fills its track up to its value', () => {
    render(<Slider aria-label="Volume" value={50} min={0} max={200} onChange={() => {}} />);
    const slider = screen.getByRole('slider', { name: 'Volume' });
    expect(slider.style.getPropertyValue('--slider-fill')).toBe('25%');
    expect(slider.className).toBe('slider');
  });

  it('keeps the fill within its range', () => {
    expect(sliderFill(-5, 0, 10)).toBe(0);
    expect(sliderFill(15, 0, 10)).toBe(100);
    expect(sliderFill(1, 0, 3)).toBe(33.3);
    expect(sliderFill(5, 5, 5)).toBe(0);
  });
});

describe('the skeleton', () => {
  it('announces what is loading once, its rows decoration', () => {
    render(<Skeleton kind="message" label="Loading messages…" count={3} />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Loading messages…');
    expect(status.getAttribute('aria-busy')).toBe('true');
    expect(status.querySelectorAll('.skeleton__row[aria-hidden="true"]')).toHaveLength(3);
    expect(status.querySelectorAll('.skeleton__name')).toHaveLength(3);
  });

  it('draws plain rows without pictures', () => {
    const { container } = render(<Skeleton kind="row" label="Loading…" />);
    expect(container.querySelectorAll('.skeleton__row')).toHaveLength(4);
    expect(container.querySelector('.skeleton__avatar')).toBeNull();
  });
});

describe('the empty state', () => {
  it('shows an icon, a title and what to do', () => {
    render(
      <EmptyState icon={Hash} title="No channels yet">
        <p>Create one to start talking.</p>
      </EmptyState>,
    );
    expect(screen.getByText('No channels yet')).toBeDefined();
    expect(screen.getByText('Create one to start talking.')).toBeDefined();
  });

  it('may have a title alone', () => {
    const { container } = render(<EmptyState icon={Hash} title="Nothing here" />);
    expect(container.querySelector('.empty-state__body')).toBeNull();
  });
});

describe('the dropdown menu', () => {
  const entries = vi.fn(() => [
    { kind: 'item' as const, key: 'a', label: 'Invite people', icon: Users, select: vi.fn() },
  ]);

  it('opens below its button with focus on the first item, and closes back to it', () => {
    render(
      <DropdownMenu
        trigger={{ label: 'Server menu', content: '▾' }}
        label="Server"
        entries={entries}
      />,
    );
    const button = screen.getByRole('button', { name: 'Server menu' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const item = screen.getByRole('menuitem', { name: 'Invite people' });
    expect(document.activeElement).toBe(item);
    expect(item.querySelector('svg.icon')).not.toBeNull();
    fireEvent.keyDown(item, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('closes on its own button, without opening again', () => {
    render(
      <DropdownMenu
        trigger={{ label: 'More', content: '…', className: 'icon-button' }}
        label="More"
        entries={entries}
      />,
    );
    const button = screen.getByRole('button', { name: 'More' });
    expect(button.className).toBe('icon-button');
    fireEvent.click(button);
    fireEvent.mouseDown(button);
    fireEvent.click(button);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(document.body);
  });
});
