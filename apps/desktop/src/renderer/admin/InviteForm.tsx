// Creating an invitation (docs/spec/chat.md §1): for `member` by default, or for a role
// below one's own, with unlimited uses for 7 days unless the member changes them. On a
// server with approval (ADR 0024), a member invited needs approval unless a moderator or
// above turns it off: they join as a new member, who sees only the welcome channel.

import type { CreateInvitation, Member, Role } from '@partycast/protocol';
import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
} from 'react';
import { useRequest } from '../app/useRequest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import { roleLabel } from '../shell/MemberList';
import type { ServerConnection } from '../store/server-connection';
import { Button } from '../ui/buttons';
import { Select, Switch } from '../ui/controls';
import { DialogButtons } from '../ui/Dialog';
import { Field, FieldError } from '../ui/fields';
import { createInvitation } from './api';
import { canSkipApproval, invitableRoles } from './roles';

const HOUR = 3600;

/** How long a link lasts, in seconds; absent never expires. */
const EXPIRY = {
  hour: HOUR,
  halfDay: 12 * HOUR,
  day: 24 * HOUR,
  week: 7 * 24 * HOUR,
  month: 30 * 24 * HOUR,
  never: undefined,
} as const;

type Expiry = keyof typeof EXPIRY;

/** How many people may join with a link; `0` is no limit. */
const USES = [0, 1, 5, 10, 25, 100] as const;

interface Choices {
  readonly role: Role;
  readonly uses: number;
  readonly expiry: Expiry;
  /** A member invited joins as a new member, until a moderator approves them. */
  readonly approval: boolean;
}

export const DEFAULT_CHOICES: Choices = {
  role: 'member',
  uses: 0,
  expiry: 'week',
  approval: true,
};

/** The request for `choices`, leaving out the limits that are not set. */
export function invitationRequest({ role, uses, expiry, approval }: Choices): CreateInvitation {
  const expiresIn = EXPIRY[expiry];
  return {
    role: role === 'member' && approval ? 'newMember' : role,
    ...(uses > 0 ? { maxUses: uses } : {}),
    ...(expiresIn === undefined ? {} : { expiresIn }),
  };
}

export interface InviteFormProps {
  readonly connection: ServerConnection;
  readonly me: Member | undefined;
  readonly on: {
    /** The new invitation's link; `undefined` when the server's link could not be verified. */
    created(link: string | undefined): void;
    /** Offers a Cancel button that calls this. */
    cancel?(): void;
    /** Called with whether a request is in flight, which the dialog may not close during. */
    busy?(pending: boolean): void;
  };
}

export function InviteForm(props: InviteFormProps) {
  const { t } = useI18n();
  const form = useInviteForm(props);
  const { cancel } = props.on;
  return (
    <form className="admin-form invite-form" onSubmit={form.submit}>
      <div className="invite-form__choices">
        <ChoiceField
          field={roleField(t, form.roles, form.role)}
          change={(role) => form.change({ role })}
        />
        <ChoiceField
          field={usesField(t, form.choices.uses)}
          change={(uses) => form.change({ uses })}
        />
        <ChoiceField
          field={expiryField(t, form.choices.expiry)}
          change={(expiry) => form.change({ expiry })}
        />
      </div>
      {form.approval.offered ? (
        <ApprovalField approval={form.approval} change={(approval) => form.change({ approval })} />
      ) : null}
      <FieldError text={form.refused} />
      <FormButtons pending={form.pending} {...(cancel ? { cancel } : {})} />
    </form>
  );
}

/**
 * The choices and sending them. A role the member may no longer give, after a demotion
 * while the form is open, falls back to `member`, which the select then shows too.
 */
function useInviteForm({ connection, me, on }: InviteFormProps) {
  const { t } = useI18n();
  const [choices, setChoices] = useState(DEFAULT_CHOICES);
  const request = useRequest();
  const roles = invitableRoles(me);
  const role = roles.includes(choices.role) ? choices.role : 'member';
  const approval = useApproval(connection, me, role, choices.approval);
  const { busy } = on;
  useEffect(() => busy?.(request.pending), [busy, request.pending]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const body = invitationRequest({ ...choices, role, approval: approval.needed });
    request.run(() => createInvitation(connection.rest, connection.server, body), on.created);
  };
  const refused =
    request.failure && t('admin.invite.failed', { reason: failureMessage(t, request.failure) });
  const change = (update: Partial<Choices>) => setChoices({ ...choices, ...update });
  return { choices, roles, role, approval, change, submit, refused, pending: request.pending };
}

interface Approval {
  /** Whether the choice shows: the server has approval, and a member is invited. */
  readonly offered: boolean;
  /** Whether the invitation needs approval. */
  readonly needed: boolean;
  /** Whether the member may turn it off. */
  readonly optional: boolean;
}

/** Whether a `role` invitation needs approval, which only moderators and above may skip. */
function useApproval(
  connection: ServerConnection,
  me: Member | undefined,
  role: Role,
  chosen: boolean,
): Approval {
  const server = useSyncExternalStore(connection.subscribe, () => connection.getState().approvals);
  const optional = canSkipApproval(me);
  // Until the server is known to lack approval, a member invited needs it.
  const offered = server !== false && role === 'member';
  return { offered, optional, needed: offered && (chosen || !optional) };
}

/** "Needs approval", on by default; fixed on for members, with why. */
function ApprovalField(props: { approval: Approval; change(approval: boolean): void }) {
  const { t } = useI18n();
  const id = useId();
  const { approval, change } = props;
  return (
    <div className="invite-form__approval">
      <label className="invite-form__check" htmlFor={id}>
        <Switch
          id={id}
          checked={approval.needed}
          disabled={!approval.optional}
          aria-describedby={`${id}-hint`}
          onChange={(event) => change(event.target.checked)}
        />
        {t('admin.invite.approval')}
      </label>
      <p id={`${id}-hint`} className="field-hint">
        {t(approval.optional ? 'admin.invite.approvalHint' : 'admin.invite.approvalFixed')}
      </p>
    </div>
  );
}

/** Cancel, when the form offers it, and Create link, disabled while it is sent. */
function FormButtons({ pending, cancel }: { pending: boolean; cancel?: () => void }) {
  const { t } = useI18n();
  return (
    <DialogButtons>
      {cancel ? (
        <Button variant="quiet" disabled={pending} onClick={cancel}>
          {t('admin.cancel')}
        </Button>
      ) : null}
      <Button type="submit" variant="primary" disabled={pending}>
        {t(pending ? 'admin.invite.creating' : 'admin.invite.create')}
      </Button>
    </DialogButtons>
  );
}

interface ChoiceList<T> {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
}

function roleField(t: Translate, roles: readonly Role[], value: Role): ChoiceList<Role> {
  const options = roles.map((role) => ({ value: role, label: roleLabel(t, role) }));
  return { label: t('admin.invite.role'), value, options };
}

function usesField(t: Translate, value: number): ChoiceList<number> {
  const options = USES.map((uses) => ({
    value: uses,
    label: uses === 0 ? t('admin.invite.unlimited') : t('admin.invite.useCount', { count: uses }),
  }));
  return { label: t('admin.invite.uses'), value, options };
}

function expiryField(t: Translate, value: Expiry): ChoiceList<Expiry> {
  const options = (Object.keys(EXPIRY) as Expiry[]).map((expiry) => ({
    value: expiry,
    label: expiry === 'never' ? t('admin.invite.never') : t(`admin.invite.expiryChoice.${expiry}`),
  }));
  return { label: t('admin.invite.expiry'), value, options };
}

/** A labelled select over `field.options`, which passes the chosen value on. */
function ChoiceField<T extends string | number>(props: {
  field: ChoiceList<T>;
  change(value: T): void;
}) {
  const id = useId();
  const { field, change } = props;
  const choose = ({ target }: ChangeEvent<HTMLSelectElement>) => {
    const option = field.options.find((choice) => String(choice.value) === target.value);
    if (option) {
      change(option.value);
    }
  };
  return (
    <div className="invite-form__field">
      <Field id={id} label={field.label}>
        <Select id={id} value={String(field.value)} onChange={choose}>
          {field.options.map((option) => (
            <option key={String(option.value)} value={String(option.value)}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}
