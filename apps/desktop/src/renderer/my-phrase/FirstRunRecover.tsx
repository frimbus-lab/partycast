// "Recover with my recovery phrase" on the first-run screen (ADR 0033): opens the secure
// window, where the person types the words and one server's address; once it recovered,
// the app opens with every server it found. Anything else is said beside the button.

import { useI18n } from '../i18n/context';
import { TextButton } from '../ui/buttons';
import { Progress } from './PhraseGroup';
import { saidText } from './phrase-text';
import { usePhraseAction } from './usePhrase';

export function FirstRunRecover({ recovered }: { recovered(): void }) {
  const { t } = useI18n();
  const action = usePhraseAction(recovered);
  const said = action.said && action.said.outcome !== 'done' ? action.said : undefined;
  return (
    <>
      <p className="field-hint">
        {t('linkGuest.recoverHint')}{' '}
        <TextButton disabled={action.running !== null} onClick={() => action.run('recover')}>
          {t('linkGuest.recover')}
        </TextButton>
      </p>
      {said ? (
        <p className="note" role="status">
          {saidText(t, said)}
        </p>
      ) : null}
      <Progress />
    </>
  );
}
