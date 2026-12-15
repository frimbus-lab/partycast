import { beforeEach, describe, expect, it } from 'vitest';

import { type Card, type Language, STRINGS, type Strings } from '../i18n';
import type { State } from '../state';
import { loadPage } from '../test-support/page';
import { type Elements, findElements } from './elements';
import { Renderer, renderStatic } from './render';

const SHOW = { nickname: 'Bia', serverName: 'Os Amigos' };

function page(language: Language = 'en') {
  loadPage();
  const elements = findElements(document);
  const strings = STRINGS[language];
  renderStatic(elements, strings, language);
  return { elements, strings, renderer: new Renderer(elements, strings) };
}

const visible = (element: HTMLElement) => !element.hidden;

/** What a person sees of a card: its words and what they can press. */
function card(elements: Elements) {
  return {
    card: visible(elements.card),
    stage: visible(elements.stage),
    title: elements.cardTitle.textContent,
    body: elements.cardBody.textContent,
    watch: visible(elements.watch),
    retry: visible(elements.retry),
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe.each(['en', 'pt-BR'] as const)('in %s', (language) => {
  const cards: [State, boolean, (strings: Strings) => Card][] = [
    [{ kind: 'invalid' }, false, (strings) => strings.invalid],
    [{ kind: 'connecting' }, false, (strings) => strings.connecting],
    [{ kind: 'unknown' }, false, (strings) => strings.unknown],
    [{ kind: 'full' }, true, (strings) => strings.full],
    [{ kind: 'disabled' }, false, (strings) => strings.disabled],
    [{ kind: 'limited' }, true, (strings) => strings.limited],
    [{ kind: 'unreachable' }, true, (strings) => strings.unreachable],
    [{ kind: 'ended', show: SHOW }, false, (strings) => strings.ended(SHOW)],
    [{ kind: 'ended' }, false, (strings) => strings.ended(undefined)],
    [{ kind: 'lost', show: SHOW }, true, (strings) => strings.lost],
    [{ kind: 'lost' }, true, (strings) => strings.lost],
  ];

  it.each(cards)(
    '%j is a card of words, with "Try again" when it may pass: %s',
    (state, retry, of) => {
      const { elements, strings, renderer } = page(language);
      renderer.render(state);
      const words = of(strings);
      expect(card(elements)).toEqual({
        card: true,
        stage: false,
        title: words.title,
        body: words.body,
        watch: false,
        retry,
      });
      expect(elements.status.textContent).toBe(words.title);
      expect(document.activeElement).toBe(elements.cardTitle);
      expect(elements.root.lang).toBe(language);
    },
  );

  it('waits for "Watch", focused, and asks for nothing else', () => {
    const { elements, strings, renderer } = page(language);
    renderer.render({ kind: 'ready' });
    expect(card(elements)).toMatchObject({ watch: true, retry: false, title: strings.ready.title });
    expect(elements.cardBody.textContent).toBe(strings.ready.body);
    expect(document.activeElement).toBe(elements.watch);
    expect(elements.watch.textContent).toBe(strings.ready.submit);
    expect(document.querySelector('input:not([type="range"])')).toBeNull();
  });

  it.each([
    ['waiting', true],
    ['watching', false],
    ['paused', true],
    ['reconnecting', true],
  ] as const)('shows %s on the stage, with words over the picture: %s', (kind, words) => {
    const { elements, strings, renderer } = page(language);
    renderer.render({ kind, show: SHOW, soundBlocked: false, watching: undefined });
    expect(visible(elements.stage) && !visible(elements.card)).toBe(true);
    expect(elements.stageTitle.textContent).toBe(strings.stage.title(SHOW));
    expect(visible(elements.overlay)).toBe(words);
    const text = kind === 'reconnecting' ? strings.stage.reconnecting : strings.stage[kind](SHOW);
    expect(elements.overlay.textContent).toBe(text);
    expect(elements.status.textContent).toBe(text);
    expect(elements.server.textContent).toBe('Os Amigos');
    expect(document.activeElement).toBe(elements.stageTitle);
    expect(visible(elements.sound)).toBe(false);
  });

  it('shows how many watch once the room has said, with words for screen readers', () => {
    const { elements, strings, renderer } = page(language);
    renderer.render({ kind: 'waiting', show: SHOW, soundBlocked: false, watching: undefined });
    expect(visible(elements.viewers)).toBe(false);
    for (const watching of [1, 3]) {
      renderer.render({ kind: 'watching', show: SHOW, soundBlocked: false, watching });
      const words = strings.stage.viewers(watching);
      expect(visible(elements.viewers)).toBe(true);
      expect(elements.viewersText.textContent).toBe(words.text);
      expect(elements.viewersText.getAttribute('aria-hidden')).toBe('true');
      expect(elements.viewersLabel.textContent).toBe(words.label);
    }
    // The count changes quietly: the live region says only what the stage says.
    expect(elements.status.textContent).toBe(strings.stage.watching(SHOW));
  });

  it('offers to turn the sound on when the browser holds it back', () => {
    const { elements, strings, renderer } = page(language);
    renderer.render({ kind: 'watching', show: SHOW, soundBlocked: true, watching: undefined });
    expect(visible(elements.sound)).toBe(true);
    expect(elements.sound.textContent).toBe(strings.stage.sound);
  });

  it('keeps the focus where it is while the stage changes', () => {
    const { elements, renderer } = page(language);
    renderer.render({ kind: 'waiting', show: SHOW, soundBlocked: false, watching: undefined });
    elements.volume.focus();
    // Every stage state to every other, a paused share that resumes included.
    for (const kind of ['watching', 'paused', 'watching', 'reconnecting', 'waiting'] as const) {
      renderer.render({ kind, show: SHOW, soundBlocked: false, watching: undefined });
      expect(document.activeElement, kind).toBe(elements.volume);
    }
  });

  it('names the server once known, and only then', () => {
    const { elements, renderer } = page(language);
    renderer.render({ kind: 'connecting' });
    expect(visible(elements.server)).toBe(false);
    renderer.render({ kind: 'ended', show: SHOW });
    expect(elements.server.textContent).toBe('Os Amigos');
  });

  it('says each change once in the live region', () => {
    const { elements, renderer } = page(language);
    renderer.render({ kind: 'waiting', show: SHOW, soundBlocked: false, watching: undefined });
    elements.status.textContent = '';
    renderer.render({ kind: 'waiting', show: SHOW, soundBlocked: true, watching: undefined });
    expect(elements.status.textContent).toBe('');
  });

  it('labels the controls and the licenses', () => {
    const { elements, strings } = page(language);
    expect(elements.controls.getAttribute('aria-label')).toBe(strings.controls.group);
    expect(elements.volume.getAttribute('aria-label')).toBe(strings.controls.volume);
    expect(elements.licenses.textContent).toBe(strings.licenses);
    expect(elements.licenses.getAttribute('href')).toBe('/watch/third-party-notices.txt');
  });
});

describe('the page', () => {
  it('lacks nothing the view needs', () => {
    loadPage();
    document.getElementById('volume')?.remove();
    expect(() => findElements(document)).toThrow('#volume');
  });

  it('needs a window', () => {
    const detached = document.implementation.createHTMLDocument('');
    expect(() => findElements(detached)).toThrow('window');
  });

  it('says what it is doing before its script runs', () => {
    loadPage();
    expect(document.getElementById('card-title')?.textContent?.trim()).not.toBe('');
  });
});
