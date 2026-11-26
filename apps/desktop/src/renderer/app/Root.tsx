// The app's frame: the server rail once a server is joined, and the current screen.

import { type ReactNode, useRef } from 'react';

import { useI18n } from '../i18n/context';
import { AddServerScreen } from '../join/AddServerScreen';
import { JoinFlow } from '../join/JoinFlow';
import { GlobalShortcuts } from '../keyboard/GlobalShortcuts';
import { PreferencesMenu } from '../preferences/PreferencesMenu';
import { ServerRail } from '../shell/ServerRail';
import { ServerView } from '../shell/ServerView';
import { IdentityNotice } from './IdentityNotice';
import { useServices } from './services';
import { type AppModel, useAppModel } from './useAppModel';
import { screenKey, useScreenFocus } from './useScreenFocus';

export function Root() {
  const { t } = useI18n();
  const model = useAppModel();
  const { view, servers, actions } = model;
  const body = useRef<HTMLDivElement>(null);
  useScreenFocus(screenKey(view), body);
  return (
    <div className="app">
      <a className="skip-link" href="#content">
        {t('app.skipToContent')}
      </a>
      <IdentityNotice />
      <div ref={body} className={servers.length > 0 ? 'app__body app__body--rail' : 'app__body'}>
        {servers.length > 0 ? (
          <ServerRail
            servers={servers}
            selected={view.kind === 'server' ? view.origin : undefined}
            on={{ open: actions.openServer, add: actions.addServer }}
          />
        ) : null}
        <Screen model={model} />
      </div>
      <GlobalShortcuts platform={navigator.platform} />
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
  if (view.kind === 'add') {
    const options = {
      firstRun: servers.length === 0,
      submit: actions.openLink,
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

/** Screens outside a server keep the preferences in the top corner. */
function Corner({ children }: { children: ReactNode }) {
  return (
    <main id="content" className="screen" tabIndex={-1}>
      <div className="screen__corner">
        <PreferencesMenu />
      </div>
      {children}
    </main>
  );
}
