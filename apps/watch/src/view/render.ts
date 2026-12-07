// Shows a state: a card of words with what the guest can do, or the stage. Moves focus to
// what changed and says it in the live region, for keyboard and screen reader users.

import type { Card, Strings } from '../i18n';
import { isStage, type Stage, type State } from '../state';
import type { Elements } from './elements';

const RETRYABLE = new Set(['full', 'limited', 'unreachable', 'lost']);

/** The words of a state shown as a card. */
export function cardOf(state: Exclude<State, Stage>, strings: Strings): Card {
  switch (state.kind) {
    case 'name':
      return strings.name;
    case 'ended':
      return strings.ended(state.show);
    default:
      return strings[state.kind];
  }
}

/** What the live region says for `state`. */
export function announcement(state: State, strings: Strings): string {
  if (!isStage(state)) {
    const card = cardOf(state, strings);
    return state.kind === 'name' && state.problem ? strings.name[state.problem] : card.title;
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
    elements.form.hidden = state.kind !== 'name';
    elements.retry.hidden = !RETRYABLE.has(state.kind);
    const problem = state.kind === 'name' ? state.problem : undefined;
    elements.nameError.textContent = problem ? strings.name[problem] : '';
    elements.nameError.hidden = problem === undefined;
    elements.name.setAttribute('aria-invalid', String(problem !== undefined));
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
    this.#renderServer(state.show.serverName);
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

  /** The name field when asking for a name, else the new view's heading. */
  #focus(state: State): void {
    const { elements } = this;
    if (state.kind === 'name') {
      elements.name.focus();
    } else {
      (isStage(state) ? elements.stageTitle : elements.cardTitle).focus();
    }
  }
}

/** Fills in the texts that never change, in the page's language. */
export function renderStatic(elements: Elements, strings: Strings, language: string): void {
  elements.root.lang = language;
  elements.nameLabel.textContent = strings.name.label;
  elements.nameHint.textContent = strings.name.hint;
  elements.watch.textContent = strings.name.submit;
  elements.retry.textContent = strings.retry;
  elements.sound.textContent = strings.stage.sound;
  elements.controls.setAttribute('aria-label', strings.controls.group);
  elements.volume.setAttribute('aria-label', strings.controls.volume);
  elements.pictureInPictureLabel.textContent = strings.controls.pictureInPicture;
  elements.pictureInPicture.title = strings.controls.pictureInPicture;
  elements.licenses.textContent = strings.licenses;
}
