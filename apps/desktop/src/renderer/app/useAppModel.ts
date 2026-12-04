// Which screen the app shows, and the servers it knows. On start it loads the joined
// servers and takes any invitation or recovery link the operating system opened the app
// with; later ones arrive through `onInvitation` and `recovery.onLink`. A link always wins
// the screen. A recovery link's code stays in the main process: the screen has a handle.

import { useCallback, useEffect, useMemo, useState } from 'react';

import type { ServerSession, ServerSummary } from '../../shared/servers';
import { type JoinChoices, rememberJoin } from '../profile/custom';
import { looksLikeRecoveryLink } from '../recover/recover-text';
import { useServices } from './services';

export type View =
  | { readonly kind: 'starting' }
  | { readonly kind: 'loadFailed' }
  | { readonly kind: 'add' }
  /** Joining with a server's address, without an invitation link (joining.md §4). */
  | { readonly kind: 'address' }
  | { readonly kind: 'join'; readonly link: string }
  /** `handle` names the link in the main process; `null` for a pasted one that did not parse. */
  | { readonly kind: 'recover'; readonly handle: string | null }
  | { readonly kind: 'server'; readonly origin: string };

export interface AppActions {
  openServer(origin: string): void;
  addServer(): void;
  /** Joins with a server's address instead of an invitation link. */
  joinByAddress(): void;
  /** Opens a pasted link: an invitation, or a recovery link, which the main process keeps. */
  openLink(link: string): void;
  joined(session: ServerSession, choices: JoinChoices): void;
  /** Leaves the add or join screen for the first server, or the add screen. */
  leave(): void;
  /** Reloads the server list after one was forgotten. */
  refresh(): Promise<void>;
  /** Reloads the list after the shown server was left or forgotten, and shows the next. */
  forgotten(): Promise<void>;
}

export interface AppModel {
  readonly view: View;
  readonly servers: readonly ServerSummary[];
  readonly actions: AppActions;
}

const home = (servers: readonly ServerSummary[]): View =>
  servers[0] ? { kind: 'server', origin: servers[0].origin } : { kind: 'add' };

export function useAppModel(): AppModel {
  const [view, setView] = useState<View>({ kind: 'starting' });
  const { servers, load } = useServerList();
  useStartup(load, setView);
  useRecoveryLinks(setView);
  const actions = useActions({ servers, load, setView });
  return { view, servers, actions };
}

/** The joined servers, with one connection each. */
function useServerList() {
  const { bridge, connections } = useServices();
  const [servers, setServers] = useState<readonly ServerSummary[]>([]);
  const load = useCallback(async () => {
    const list = await bridge.servers.list();
    connections.sync(list);
    setServers(list);
    return list;
  }, [bridge, connections]);
  // A linked device may have had this one join a server, or a revocation forget one.
  useEffect(
    () => bridge.devices.onChange(() => void load().catch(reportLoadFailure)),
    [bridge, load],
  );
  return { servers, load };
}

interface ActionContext {
  readonly servers: readonly ServerSummary[];
  readonly load: () => Promise<readonly ServerSummary[]>;
  readonly setView: (view: View) => void;
}

function useActions({ servers, load, setView }: ActionContext): AppActions {
  const { bridge, connections, settings, profileSync } = useServices();
  return useMemo<AppActions>(
    () => ({
      openServer: (origin) => setView({ kind: 'server', origin }),
      addServer: () => setView({ kind: 'add' }),
      joinByAddress: () => setView({ kind: 'address' }),
      openLink: (link) => openLink(bridge, link, setView),
      // The server's profile is recorded before it connects, so the default never
      // replaces what the person chose for it (ADR 0016).
      joined: (session, choices) => {
        const { origin } = session.server;
        const open = () => {
          connections.add(session);
          setView({ kind: 'server', origin });
          load().catch(reportLoadFailure);
          if (choices.picture) {
            void profileSync.sendJoinPicture(origin, choices.picture);
          }
        };
        rememberJoin({ settings, profile: bridge.profile }, session, choices)
          .catch((error: unknown) => console.error('Could not record the server’s profile', error))
          .finally(open)
          .catch((error: unknown) => console.error('Could not open the server joined', error));
      },
      leave: () => setView(home(servers)),
      refresh: () => load().then(() => undefined, reportLoadFailure),
      forgotten: () => load().then((list) => setView(home(list)), reportLoadFailure),
    }),
    [bridge, connections, settings, profileSync, load, servers, setView],
  );
}

/** Loads the servers and the waiting invitation, then listens for more invitations. */
function useStartup(
  load: () => Promise<readonly ServerSummary[]>,
  setView: (change: (view: View) => View) => void,
) {
  const { bridge, navigation } = useServices();
  useEffect(
    () => navigation.onOpen((origin) => setView(() => ({ kind: 'server', origin }))),
    [navigation, setView],
  );
  useEffect(() => {
    const openLink = (link: string) => setView(() => ({ kind: 'join', link }));
    const unsubscribe = bridge.servers.onInvitation(openLink);
    load().then(
      (list) => setView((view) => (view.kind === 'starting' ? home(list) : view)),
      (error: unknown) => {
        reportLoadFailure(error);
        setView(() => ({ kind: 'loadFailed' }));
      },
    );
    // Under StrictMode this runs twice; the second take finds nothing, which is harmless.
    bridge.servers.takeInvitation().then(
      (link) => link !== null && openLink(link),
      (error: unknown) => console.error('Could not take the invitation', error),
    );
    return unsubscribe;
  }, [bridge, load, setView]);
}

/** Recovery links the operating system delivers, at start and while the app runs. */
function useRecoveryLinks(setView: (change: (view: View) => View) => void) {
  const { bridge } = useServices();
  useEffect(() => {
    const open = (handle: string) => setView(() => ({ kind: 'recover', handle }));
    const unsubscribe = bridge.recovery.onLink(open);
    bridge.recovery.take().then(
      (handle) => handle !== null && open(handle),
      (error: unknown) => console.error('Could not take the recovery link', error),
    );
    return unsubscribe;
  }, [bridge, setView]);
}

/** A pasted recovery link goes to the main process, which keeps it; any other is joined. */
function openLink(
  bridge: ReturnType<typeof useServices>['bridge'],
  link: string,
  setView: (view: View) => void,
): void {
  if (!looksLikeRecoveryLink(link)) {
    setView({ kind: 'join', link });
    return;
  }
  bridge.recovery.open(link).then(
    (handle) => setView({ kind: 'recover', handle }),
    (error: unknown) => {
      console.error('Could not open the recovery link', error);
      setView({ kind: 'recover', handle: null });
    },
  );
}

function reportLoadFailure(error: unknown): void {
  console.error('Could not load the joined servers', error);
}
