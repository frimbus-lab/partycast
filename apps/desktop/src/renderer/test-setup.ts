import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

// Views render in a window of the app's default size, 1280 by 800, not jsdom's 1024 by
// 768, which would be narrow enough to move the member list out of the way.
beforeEach(() => {
  window.innerWidth = 1280;
  window.innerHeight = 800;
});

afterEach(cleanup);
