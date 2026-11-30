// What views inside a server may ask of the app's list of servers: to reload it after
// the server was left or forgotten, and show the next one.

import { createContext, useContext } from 'react';

export interface ServerList {
  /** A server was left or forgotten in the main process: reload, and leave its screen. */
  forgotten(): Promise<void>;
}

export const ServerListContext = createContext<ServerList>({
  forgotten: () => Promise.resolve(),
});

export const useServerList = (): ServerList => useContext(ServerListContext);
