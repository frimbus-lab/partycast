// Picking a picture: the main process asks for the file and checks its header; the
// renderer decodes it and crops the centre square to 512 pixels. Resolves with the PNG,
// or says why there is none.

import { useState } from 'react';

import type { PictureProblem } from '../../shared/profile';
import { useServices } from '../app/services';

export type PickProblem = PictureProblem | 'failed';

export function usePicturePick() {
  const { bridge, crop } = useServices();
  const [problem, setProblem] = useState<PickProblem>();
  const pick = async (): Promise<Uint8Array | undefined> => {
    setProblem(undefined);
    try {
      const picked = await bridge.profile.pickPicture();
      if (!picked.ok) {
        setProblem(picked.problem === 'cancelled' ? undefined : picked.problem);
        return undefined;
      }
      return await crop(picked.bytes, picked.type);
    } catch (error) {
      console.error('Could not use the picture', error);
      // The crop refuses a picture whose decoded size is beyond the limits.
      setProblem(error instanceof RangeError ? 'tooLarge' : 'unreadable');
      return undefined;
    }
  };
  return { pick, problem, setProblem };
}
