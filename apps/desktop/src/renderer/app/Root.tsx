// The app's frame: the title bar, the server rail once a server is joined, the current
// screen, and the User Settings over them while open.

import { type ReactNode, useRef, useSyncExternalStore } from 'react';

import { useI18n } from '../i18n/context';
import { AddressFlow } from '../join/AddressFlow';
import { AddServerScreen } from '../join/AddServerScreen';
import { JoinFlow } from '../join/JoinFlow';
import { GlobalShortcuts } from '../keyboard/GlobalShortcuts';
import { isMac } from '../keyboard/shortcuts';
import { LinkToDeviceFlow } from '../linking/LinkToDeviceFlow';
import { PhraseBanner } from '../my-phrase/PhraseBanner';
import { RecoverFlow } from '../recover/RecoverFlow';
import { SettingsButton } from '../settings/SettingsButton';
import { UserSettings } from '../settings/UserSettings';
import { ServerRail } from '../shell/ServerRail';
import { ServerView } from '../shell/ServerView';
import { IdentityNotice } from './IdentityNotice';
import { ServerListContext } from './server-list';
import { useServices } from './services';
import { TitleBar } from './TitleBar';
import { type AppModel, useAppModel } from './useAppModel';
import { screenKey, useScreenFocus } from './useScreenFocus';

export function Root() {
  const { overlays } = useServices();
  const overlay = useSyncExternalStore(overlays.subscribe, overlays.get);
  const mac = isMac(navigator.platform);
  return (
    <div className="app">
      <TitleBar mac={mac} inert={overlay?.kind === 'settings'} />
      <Body inert={overlay?.kind === 'settings'} />
      {overlay?.kind === 'settings' ? <UserSettings section={overlay.section} mac={mac} /> : null}
      <GlobalShortcuts platform={navigator.platform} />
    </div>
  );
}

/** Everything under the title bar; inert while the User Settings cover it. */
function Body({ inert }: { inert: boolean }) {
  const { t } = useI18n();
  const model = useAppModel();
  const { view, servers, actions } = model;
  const body = useRef<HTMLDivElement>(null);
  useScreenFocus(screenKey(view), body);
  return (
    <div className="app__main" inert={inert}>
      <a className="skip-link" href="#content">
        {t('app.skipToContent')}
      </a>
      <IdentityNotice />
      <PhraseBanner />
      <div ref={body} className={servers.length > 0 ? 'app__body app__body--rail' : 'app__body'}>
        {servers.length > 0 ? (
          <ServerRail
            servers={servers}
            selected={view.kind === 'server' ? view.origin : undefined}
            on={{ open: actions.openServer, add: actions.addServer }}
          />
        ) : null}
        <ServerListContext value={{ forgotten: actions.forgotten }}>
          <Screen model={model} />
        </ServerListContext>
      </div>
    </div>
  );
}

function Screen({ model: { view, servers, actions } }: { model: AppModel }) {
  const { connections } = useServices();
  const connection = view.kind === 'server' ? connections.get(view.origin) : undefined;
  if (connection) {
    return <ServerView key={connection.server.origin} connection={connection} />;
  }
  if (view.kind === 'join') {
    const on = { ...actions, open: actions.openServer, forgotten: actions.refresh };
    return (
      <Corner>
        <JoinFlow key={view.link} link={view.link} known={servers} on={on} />
      </Corner>
    );
  }
  if (view.kind === 'address') {
    const on = { ...actions, open: actions.openServer, forgotten: actions.refresh };
    return (
      <Corner>
        <AddressFlow on={on} />
      </Corner>
    );
  }
  if (view.kind === 'recover') {
    return <Corner>{recoverFlow(view.handle, actions)}</Corner>;
  }
  if (view.kind === 'link') {
    return (
      <Corner>
        <LinkToDeviceFlow
          key={view.code ?? ''}
          code={view.code}
          on={{ done: actions.home, back: actions.leave }}
        />
      </Corner>
    );
  }
  if (view.kind === 'add') {
    const options = {
      firstRun: servers.length === 0,
      submit: actions.openLink,
      byAddress: actions.joinByAddress,
      linkDevice: actions.linkDevice,
      recovered: actions.home,
      back: actions.leave,
    };
    return (
      <Corner>
        <AddServerScreen options={options} />
      </Corner>
    );
  }
  return <Starting failed={view.kind === 'loadFailed'} />;
}

/** The screen of a recovery link, new for each link. */
function recoverFlow(handle: string | null, actions: AppModel['actions']) {
  return <RecoverFlow key={handle ?? ''} handle={handle} on={actions} />;
}

function Starting({ failed }: { failed: boolean }) {
  const { t } = useI18n();
  return (
    <main id="content" className="stage" tabIndex={-1}>
      <p className="note" role={failed ? 'alert' : 'status'}>
        {failed ? t('app.loadFailed') : t('app.starting')}
      </p>
    </main>
  );
}

/** Screens outside a server keep the settings' gear in the top corner. */
function Corner({ children }: { children: ReactNode }) {
  return (
    <main id="content" className="screen" tabIndex={-1}>
      <div className="screen__corner">
        <SettingsButton />
      </div>
      {children}
    </main>
  );
}
