// The page's elements, from index.html.

export interface Elements {
  readonly root: HTMLElement;
  readonly server: HTMLElement;
  readonly card: HTMLElement;
  readonly cardTitle: HTMLElement;
  readonly cardBody: HTMLElement;
  readonly form: HTMLFormElement;
  readonly nameLabel: HTMLElement;
  readonly name: HTMLInputElement;
  readonly nameHint: HTMLElement;
  readonly nameError: HTMLElement;
  readonly watch: HTMLButtonElement;
  readonly retry: HTMLButtonElement;
  readonly stage: HTMLElement;
  readonly stageTitle: HTMLElement;
  readonly video: HTMLVideoElement;
  readonly overlay: HTMLElement;
  readonly sound: HTMLButtonElement;
  readonly controls: HTMLElement;
  readonly mute: HTMLButtonElement;
  readonly muteLabel: HTMLElement;
  readonly volume: HTMLInputElement;
  readonly pictureInPicture: HTMLButtonElement;
  readonly pictureInPictureLabel: HTMLElement;
  readonly fullscreen: HTMLButtonElement;
  readonly fullscreenLabel: HTMLElement;
  readonly status: HTMLElement;
  readonly licenses: HTMLAnchorElement;
}

/** The element with `id`, which must be a `type`. */
function byId<T extends HTMLElement>(document: Document, id: string, type: new () => T): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`the page has no #${id}`);
  }
  return element;
}

/** Finds every element the page needs; throws if index.html lacks one. */
export function findElements(document: Document): Elements {
  const view = document.defaultView;
  if (view === null) {
    throw new Error('the document has no window');
  }
  const { HTMLElement: Any, HTMLButtonElement: Button, HTMLInputElement: Input } = view;
  const at = <T extends HTMLElement>(id: string, type: new () => T) => byId(document, id, type);
  return {
    root: document.documentElement,
    server: at('server', Any),
    card: at('card', Any),
    cardTitle: at('card-title', Any),
    cardBody: at('card-body', Any),
    form: at('name-form', view.HTMLFormElement),
    nameLabel: at('name-label', Any),
    name: at('name', Input),
    nameHint: at('name-hint', Any),
    nameError: at('name-error', Any),
    watch: at('watch', Button),
    retry: at('retry', Button),
    stage: at('stage', Any),
    stageTitle: at('stage-title', Any),
    video: at('video', view.HTMLVideoElement),
    overlay: at('overlay', Any),
    sound: at('sound', Button),
    controls: at('controls', Any),
    mute: at('mute', Button),
    muteLabel: at('mute-label', Any),
    volume: at('volume', Input),
    pictureInPicture: at('pip', Button),
    pictureInPictureLabel: at('pip-label', Any),
    fullscreen: at('fullscreen', Button),
    fullscreenLabel: at('fullscreen-label', Any),
    status: at('status', Any),
    licenses: at('licenses', view.HTMLAnchorElement),
  };
}
