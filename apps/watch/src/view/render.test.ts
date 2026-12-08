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
    form: visible(elements.form),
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
        form: false,
        retry,
      });
      expect(elements.status.textContent).toBe(words.title);
      expect(document.activeElement).toBe(elements.cardTitle);
      expect(elements.root.lang).toBe(language);
    },
  );

  it('asks for a name, with the field focused and labelled', () => {
    const { elements, strings, renderer } = page(language);
    renderer.render({ kind: 'name' });
    expect(card(elements)).toMatchObject({ form: true, retry: false, title: strings.name.title });
    expect(document.activeElement).toBe(elements.name);
    expect(elements.name.labels?.[0]?.textContent).toBe(strings.name.label);
    expect(elements.name.getAttribute('aria-invalid')).toBe('false');
    expect(elements.nameError.hidden).toBe(true);
    expect(elements.watch.textContent).toBe(strings.name.submit);
  });

  it.each(['empty', 'long', 'hidden', 'blank', 'refused'] as const)(
    'says why a name was not accepted: %s',
    (problem) => {
      const { elements, strings, renderer } = page(language);
      renderer.render({ kind: 'name' });
      renderer.render({ kind: 'name', problem });
      expect(elements.nameError.hidden).toBe(false);
      expect(elements.nameError.textContent).toBe(strings.name[problem]);
      expect(elements.name.getAttribute('aria-invalid')).toBe('true');
      expect(elements.name.getAttribute('aria-describedby')).toContain('name-error');
      expect(elements.status.textContent).toBe(strings.name[problem]);
    },
  );

  it.each([
    ['waiting', true],
    ['watching', false],
    ['paused', true],
    ['reconnecting', true],
  ] as const)('shows %s on the stage, with words over the picture: %s', (kind, words) => {
    const { elements, strings, renderer } = page(language);
    renderer.render({ kind, show: SHOW, soundBlocked: false });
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

  it('offers to turn the sound on when the browser holds it back', () => {
    const { elements, strings, renderer } = page(language);
    renderer.render({ kind: 'watching', show: SHOW, soundBlocked: true });
    expect(visible(elements.sound)).toBe(true);
    expect(elements.sound.textContent).toBe(strings.stage.sound);
  });

  it('keeps the focus where it is while the stage changes', () => {
    const { elements, renderer } = page(language);
    renderer.render({ kind: 'waiting', show: SHOW, soundBlocked: false });
    elements.volume.focus();
    // Every stage state to every other, a paused share that resumes included.
    for (const kind of ['watching', 'paused', 'watching', 'reconnecting', 'waiting'] as const) {
      renderer.render({ kind, show: SHOW, soundBlocked: false });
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
    renderer.render({ kind: 'waiting', show: SHOW, soundBlocked: false });
    elements.status.textContent = '';
    renderer.render({ kind: 'waiting', show: SHOW, soundBlocked: true });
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
