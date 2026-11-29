// The app's named icons, each a Lucide icon through the one Icon wrapper (Icon.tsx). They
// are decorative: every control that shows one has its own accessible name.

import {
  ArrowDown,
  AtSign,
  BellOff,
  ChevronDown,
  Ellipsis,
  Hash,
  Keyboard,
  MessageSquareText,
  Pencil,
  Plus,
  Reply,
  SendHorizontal,
  Settings,
  SmilePlus,
  Trash2,
  Users,
  X,
} from 'lucide-react';

import { Icon, type IconSize } from './Icon';

export { Icon };

/** An icon's size, when not the default. */
export interface Sized {
  readonly size?: IconSize;
}

const sized = ({ size }: Sized) => (size ? { size } : {});

export function ReplyIcon(props: Sized) {
  return <Icon icon={Reply} {...sized(props)} />;
}

export function EditIcon(props: Sized) {
  return <Icon icon={Pencil} {...sized(props)} />;
}

export function DeleteIcon(props: Sized) {
  return <Icon icon={Trash2} {...sized(props)} />;
}

export function MoreIcon(props: Sized) {
  return <Icon icon={Ellipsis} {...sized(props)} />;
}

/** An at sign: a reply that mentions its author. */
export function PingIcon(props: Sized) {
  return <Icon icon={AtSign} {...sized(props)} />;
}

export function CloseIcon(props: Sized) {
  return <Icon icon={X} {...sized(props)} />;
}

export function ReactIcon(props: Sized) {
  return <Icon icon={SmilePlus} {...sized(props)} />;
}

/** A plus: something to add, such as a channel. */
export function PlusIcon(props: Sized) {
  return <Icon icon={Plus} {...sized(props)} />;
}

/** A paper plane: send the message. */
export function SendIcon(props: Sized) {
  return <Icon icon={SendHorizontal} {...sized(props)} />;
}

/** An arrow pointing down: to the newest messages. */
export function ArrowDownIcon(props: Sized) {
  return <Icon icon={ArrowDown} {...sized(props)} />;
}

/** A chevron pointing down: a menu opens below. */
export function ChevronDownIcon(props: Sized) {
  return <Icon icon={ChevronDown} {...sized(props)} />;
}

export function GearIcon(props: Sized) {
  return <Icon icon={Settings} {...sized(props)} />;
}

export function KeyboardIcon(props: Sized) {
  return <Icon icon={Keyboard} {...sized(props)} />;
}

/** People: the member list. */
export function MembersIcon(props: Sized) {
  return <Icon icon={Users} {...sized(props)} />;
}

/** A hash: a text channel. */
export function HashIcon(props: Sized) {
  return <Icon icon={Hash} {...sized(props)} />;
}

/** A speech bubble: a conversation with nothing in it yet. */
export function ConversationIcon(props: Sized) {
  return <Icon icon={MessageSquareText} {...sized(props)} />;
}

/** A bell struck through: a channel muted on this device. */
export function MutedIcon(props: Sized) {
  return <Icon icon={BellOff} {...sized(props)} />;
}

/** The at sign struck through: a reply that does not mention its author. Lucide has none. */
export function NoPingIcon(props: Sized) {
  return (
    <Icon {...sized(props)}>
      <path d="M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zm0 0v1a1.75 1.75 0 0 0 3.5 0V8A6 6 0 1 0 11 13.2M2 2l12 12" />
    </Icon>
  );
}
