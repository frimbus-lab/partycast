import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWith } from '../test-support/render';
import { ChatBoundary } from './ChatBoundary';

/** Throws until `failures` runs out, as a view given data it cannot show would. */
function Fragile({ failures }: { failures: { left: number } }) {
  const [shown] = useState('channel content');
  if (failures.left > 0) {
    failures.left -= 1;
    throw new Error('cannot render this');
  }
  return <p>{shown}</p>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ChatBoundary', () => {
  it('replaces a channel view that fails to render, and tries again on request', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // React renders once more after an error before it shows the boundary.
    const failures = { left: 2 };
    renderWith(
      <ChatBoundary name="general">
        <Fragile failures={failures} />
      </ChatBoundary>,
      'pt-BR',
    );
    expect(screen.getByRole('alert').textContent).toContain('#general');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(screen.getByText('channel content')).toBeDefined();
  });
});
