// The icon beside each section of the User Settings, in their tabs.

import {
  AppWindow,
  Bell,
  CircleUserRound,
  Keyboard,
  Languages,
  type LucideIcon,
  Mic,
  MonitorSmartphone,
  Palette,
  RefreshCw,
  Wrench,
} from 'lucide-react';

import type { SettingsSection } from '../app/overlays';

export const SECTION_ICONS: Readonly<Record<SettingsSection, LucideIcon>> = {
  profile: CircleUserRound,
  devices: MonitorSmartphone,
  appearance: Palette,
  voice: Mic,
  notifications: Bell,
  keybinds: Keyboard,
  language: Languages,
  window: AppWindow,
  updates: RefreshCw,
  advanced: Wrench,
};
