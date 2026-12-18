export type P2PRuntimeMode = 'browser-libp2p' | 'electron-kubo-rpc' | 'full-node-rpc';

type Clients = { libp2pJsClients?: Record<string, unknown>; pkcRpcClients?: Record<string, unknown> };

/** GitCommons runs pkc-js in the browser, or against a PKC RPC node when the account names one. */
export const getP2PRuntimeMode = (clients?: Clients): P2PRuntimeMode | null => {
  if (Object.keys(clients?.libp2pJsClients ?? {}).length) return 'browser-libp2p';
  if (Object.keys(clients?.pkcRpcClients ?? {}).length) return 'full-node-rpc';
  return null;
};
