// Shows a state: a card of words with what the guest can do, or the stage with how many
// watch. Moves focus to what changed and says it in the live region, for keyboard and screen
// reader users; the count changes quietly, read where it is shown.

import type { Card, Strings } from '../i18n';
import { isStage, type Stage, type State } from '../state';
import type { Elements } from './elements';

const RETRYABLE = new Set(['full', 'limited', 'unreachable', 'lost']);

/** The words of a state shown as a card. */
export function cardOf(state: Exclude<State, Stage>, strings: Strings): Card {
  switch (state.kind) {
    case 'ready':
      return strings.ready;
    case 'ended':
      return strings.ended(state.show);
    default:
      return strings[state.kind];
  }
}

/** What the live region says for `state`. */
export function announcement(state: State, strings: Strings): string {
  if (!isStage(state)) {
    return cardOf(state, strings).title;
  }
  return stageText(state, strings);
}

/** The words on the stage, over the picture or in place of it. */
function stageText(state: Stage, strings: Strings): string {
  switch (state.kind) {
    case 'waiting':
      return strings.stage.waiting(state.show);
    case 'watching':
      return strings.stage.watching(state.show);
    case 'paused':
      return strings.stage.paused(state.show);
    case 'reconnecting':
      return strings.stage.reconnecting;
  }
}

export class Renderer {
  #shown: State['kind'] | undefined;
  #said = '';
  #stage = false;

  constructor(
    private readonly elements: Elements,
    private readonly strings: Strings,
  ) {}

  render(state: State): void {
    const entering = this.#shown !== state.kind;
    const stage = isStage(state);
    const wasStage =
      this.#shown === 'waiting' || this.#shown === 'watching' || this.#shown === 'reconnecting';
    this.#shown = state.kind;
    this.#stage = stage;
    this.elements.card.hidden = stage;
    this.elements.stage.hidden = !stage;
    if (stage) {
      this.#renderStage(state);
    } else {
      this.#renderCard(state);
    }
    this.#announce(announcement(state, this.strings));
    if (entering && !(stage && wasStage)) {
      this.#focus(state);
    }
  }

  #renderCard(state: Exclude<State, Stage>): void {
    const { elements, strings } = this;
    const card = cardOf(state, strings);
    elements.cardTitle.textContent = card.title;
    elements.cardBody.textContent = card.body;
    elements.cardBody.hidden = false;
    elements.watch.hidden = state.kind !== 'ready';
    elements.retry.hidden = !RETRYABLE.has(state.kind);
    const show = state.kind === 'ended' || state.kind === 'lost' ? state.show : undefined;
    this.#renderServer(show?.serverName);
  }

  #renderStage(state: Stage): void {
    const { elements, strings } = this;
    elements.stageTitle.textContent = strings.stage.title(state.show);
    elements.overlay.textContent = stageText(state, strings);
    elements.overlay.hidden = state.kind === 'watching';
    elements.overlay.dataset.tone = state.kind === 'reconnecting' ? 'warning' : 'info';
    elements.sound.hidden = !state.soundBlocked;
    this.#renderViewers(state.watching);
    this.#renderServer(state.show.serverName);
  }

  /** How many watch, once the room has said. */
  #renderViewers(watching: number | undefined): void {
    const { elements, strings } = this;
    elements.viewers.hidden = watching === undefined;
    const words =
      watching === undefined ? { text: '', label: '' } : strings.stage.viewers(watching);
    elements.viewersText.textContent = words.text;
    elements.viewersLabel.textContent = words.label;
  }

  #renderServer(name: string | undefined): void {
    this.elements.server.textContent = name ?? '';
    this.elements.server.hidden = name === undefined;
  }

  /** Says `text` in the live region, once. */
  #announce(text: string): void {
    if (text !== this.#said) {
      this.#said = text;
      this.elements.status.textContent = text;
    }
  }

  /** "Watch" when waiting for it, else the new view's heading. */
  #focus(state: State): void {
    const { elements } = this;
    if (state.kind === 'ready') {
      elements.watch.focus();
    } else {
      (isStage(state) ? elements.stageTitle : elements.cardTitle).focus();
    }
  }
}

/** Fills in the texts that never change, in the page's language. */
export function renderStatic(elements: Elements, strings: Strings, language: string): void {
  elements.root.lang = language;
  elements.watch.textContent = strings.ready.submit;
  elements.retry.textContent = strings.retry;
  elements.sound.textContent = strings.stage.sound;
  elements.controls.setAttribute('aria-label', strings.controls.group);
  elements.volume.setAttribute('aria-label', strings.controls.volume);
  elements.pictureInPictureLabel.textContent = strings.controls.pictureInPicture;
  elements.pictureInPicture.title = strings.controls.pictureInPicture;
  elements.licenses.textContent = strings.licenses;
}
