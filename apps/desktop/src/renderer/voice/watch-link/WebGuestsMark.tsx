// Beside a member whose share is also open to browser guests (their voice state has
// `webGuests`, voice.md §8): "On the web · 3", visible without hovering, with a name for
// screen readers that says what it means.

import { useI18n } from '../../i18n/context';

export function WebGuestsMark({
  count,
  className,
}: {
  count?: number | undefined;
  className: string;
}) {
  const { t } = useI18n();
  if (count === undefined) {
    return null;
  }
  const label = t('watchLink.mark.label', { count });
  return (
    <span className={`web-guests ${className}`} title={label}>
      <span aria-hidden="true">{t('watchLink.mark.text', { count })}</span>
      <span className="visually-hidden">{label}</span>
    </span>
  );
}
