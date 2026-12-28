// Loaded before Next's server.js (web/Dockerfile), which gives no access to its server. close() ends only the
// connections that are idle at that moment; one that is still answering would stay open for KEEP_ALIVE_TIMEOUT
// after it, longer than Docker waits before it kills.
import { Server } from "node:http";

const close = Server.prototype.close;
Server.prototype.close = function (...args) {
  this.keepAliveTimeout = 1;
  return close.apply(this, args);
};
