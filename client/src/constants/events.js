/**
 * Shared Socket.io event names.
 * Keep in sync with `server/src/sockets/events.js`.
 */
export const SOCKET_EVENTS = Object.freeze({
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',
  ROOM_PEERS: 'room:peers',
  PEER_JOINED: 'room:peer-joined',
  PEER_LEFT: 'room:peer-left',

  RTC_OFFER: 'rtc:offer',
  RTC_ANSWER: 'rtc:answer',
  RTC_ICE_CANDIDATE: 'rtc:ice-candidate',

  MEDIA_STATE: 'media:state',

  WHITEBOARD_STROKE: 'whiteboard:stroke',
  WHITEBOARD_CLEAR: 'whiteboard:clear',
  WHITEBOARD_REQUEST_SYNC: 'whiteboard:request-sync',
  WHITEBOARD_SYNC: 'whiteboard:sync',

  CHAT_MESSAGE: 'chat:message',
  FILE_SHARED: 'file:shared',

  APP_ERROR: 'app:error',
});
