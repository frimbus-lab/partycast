// The app's named icons, each a Lucide icon through the one Icon wrapper (Icon.tsx). They
// are decorative: every control that shows one has its own accessible name.

import {
  ArrowDown,
  AtSign,
  BellOff,
  ChevronDown,
  createLucideIcon,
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

/**
 * The at sign struck through, which Lucide lacks: its at sign with the slash its other
 * "off" icons use, so it shares their grid and weight.
 */
const AtSignOff = createLucideIcon('at-sign-off', [
  ['circle', { cx: '12', cy: '12', r: '4', key: 'ring' }],
  ['path', { d: 'M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8', key: 'tail' }],
  ['path', { d: 'm2 2 20 20', key: 'slash' }],
]);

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

/** The at sign struck through: a reply that does not mention its author. */
export function NoPingIcon(props: Sized) {
  return <Icon icon={AtSignOff} {...sized(props)} />;
}
