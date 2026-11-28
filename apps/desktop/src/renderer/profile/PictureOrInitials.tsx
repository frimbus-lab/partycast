// A picture, or the initials shown in its place when there is none.

import { initials } from '../shell/initials';

interface PictureOrInitialsProps {
  readonly url: string | undefined;
  readonly nickname: string;
  readonly className: string;
  /** Names the picture where it is the subject; empty where the text nearby does. */
  readonly alt?: string;
}

export function PictureOrInitials({ url, nickname, className, alt = '' }: PictureOrInitialsProps) {
  return url ? (
    <img className={className} src={url} alt={alt} />
  ) : (
    <span className={className} aria-hidden="true">
      {initials(nickname)}
    </span>
  );
}
