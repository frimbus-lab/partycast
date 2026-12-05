// Importing a theme file, and exporting the theme as the person sees it. The main
// process asks for the file and checks it: a file that is not a valid theme gets its
// errors listed; one with weak contrast is imported, with the pairs that miss WCAG AA.

import { useState } from 'react';

import type { Theme, ThemeImport } from '../../shared/themes/theme';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { FieldError } from '../settings/FieldError';

type Outcome = ThemeImport | { readonly exported: boolean } | { readonly failed: true };

/** `theme` is what Export saves: the theme as the person sees it. */
export function ThemeFiles({ theme }: { theme: Theme }) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const [outcome, setOutcome] = useState<Outcome>();
  const run = (action: () => Promise<Outcome>) =>
    action().then(setOutcome, (error: unknown) => {
      console.error('Theme file failed', error);
      setOutcome({ failed: true });
    });
  const save = () => bridge.themes.export(theme).then((exported) => ({ exported }));
  return (
    <section
      className="user-settings__group"
      aria-labelledby="theme-files-title"
      data-setting="themeFiles"
    >
      <h2 id="theme-files-title" className="user-settings__subheading">
        {t('settings.appearance.files')}
      </h2>
      <div className="button-row">
        <SmallButton
          label={t('settings.appearance.import')}
          click={() => run(() => bridge.themes.import())}
        />
        <SmallButton label={t('settings.appearance.export')} click={() => run(save)} />
      </div>
      {outcome ? <OutcomeNote outcome={outcome} /> : null}
    </section>
  );
}

function SmallButton({ label, click }: { label: string; click: () => unknown }) {
  return (
    <button type="button" className="button button--small" onClick={click}>
      {label}
    </button>
  );
}

function OutcomeNote({ outcome }: { outcome: Outcome }) {
  const { t } = useI18n();
  if ('failed' in outcome) {
    return <FieldError text={t('settings.appearance.fileFailed')} />;
  }
  if ('exported' in outcome) {
    return outcome.exported ? (
      <p role="status" className="field-hint">
        {t('settings.appearance.exported')}
      </p>
    ) : null;
  }
  if ('cancelled' in outcome) {
    return null;
  }
  if (!outcome.ok) {
    return <ErrorList errors={outcome.errors} />;
  }
  return <Imported outcome={outcome} />;
}

function ErrorList({ errors }: { errors: readonly string[] }) {
  const { t } = useI18n();
  return (
    <div className="note note--error" role="alert">
      <p>{t('settings.appearance.invalid')}</p>
      <ul className="theme-file__list">
        {errors.map((error) => (
          <li key={error}>
            <code>{error}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Imported({ outcome }: { outcome: Extract<ThemeImport, { ok: true }> }) {
  const { t } = useI18n();
  const { contrast } = outcome;
  return (
    <div className={contrast.length > 0 ? 'note note--warning' : 'field-hint'} role="status">
      <p>{t('settings.appearance.imported', { name: outcome.theme.name })}</p>
      {contrast.length > 0 ? (
        <>
          <p>{t('settings.appearance.contrastWarning', { count: contrast.length })}</p>
          <ul className="theme-file__list">
            {contrast.map((problem) => (
              <li key={`${problem.foreground}/${problem.background}`}>
                {t('settings.appearance.contrastPair', {
                  foreground: problem.foreground,
                  background: problem.background,
                  actual: problem.actual,
                  ratio: problem.ratio,
                })}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
