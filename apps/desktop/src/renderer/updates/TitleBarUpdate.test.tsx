import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWith, testServices } from '../test-support/render';
import { TEST_STATUS } from '../test-support/updates';
import { TitleBarUpdate } from './TitleBarUpdate';

describe('the update in the title bar', () => {
  it('shows nothing while there is nothing to do', () => {
    renderWith(<TitleBarUpdate inert={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('restarts into a downloaded update', async () => {
    const services = testServices();
    await services.updates.load();
    renderWith(<TitleBarUpdate inert={false} />, 'en', services);
    act(() => services.bridge.changeUpdates({ ...TEST_STATUS, phase: 'ready', latest: '2.0.0' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }));
    expect(services.bridge.updates.update).toHaveBeenCalledOnce();
  });

  it('opens the Updates settings for an update that is only available', async () => {
    const services = testServices();
    await services.updates.load();
    renderWith(<TitleBarUpdate inert={false} />, 'en', services);
    act(() =>
      services.bridge.changeUpdates({ ...TEST_STATUS, phase: 'available', latest: '2.0.0' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Update available' }));
    expect(services.overlays.get()).toEqual({ kind: 'settings', section: 'updates' });
  });
});
