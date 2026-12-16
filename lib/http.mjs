// One shared keep-alive pool for every outbound request (RPC, Sourcify, prices, indexer).
// Node's default closes idle sockets after 4 s, so every scan paid a fresh TCP+TLS handshake.
import { Agent, setGlobalDispatcher } from 'undici';
setGlobalDispatcher(new Agent({ keepAliveTimeout: 60_000, keepAliveMaxTimeout: 600_000, connections: 16, pipelining: 1 }));
