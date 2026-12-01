/**
 * Socket-only mode: the API is called only (1) once when the page opens, (2) when a socket event says that list changed and
 * (3) once after the socket (re)connects. No background polling and no re-read on returning to the tab - also not while the
 * socket is down: lists then stay as they were until the socket is back. Set to false to restore the polling fallback.
 */
export const SOCKET_ONLY = true;
