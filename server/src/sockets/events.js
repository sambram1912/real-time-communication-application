/**
 * Shared Socket.io event names.
 * Keep in sync with `client/src/constants/events.js`.
 */
export const SOCKET_EVENTS = Object.freeze({
  // Room lifecycle
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',
  ROOM_PEERS: 'room:peers',
  PEER_JOINED: 'room:peer-joined',
  PEER_LEFT: 'room:peer-left',

  // WebRTC signaling (Step 3)
  RTC_OFFER: 'rtc:offer',
  RTC_ANSWER: 'rtc:answer',
  RTC_ICE_CANDIDATE: 'rtc:ice-candidate',

  // Media / Screen share state notifications (Step 4)
  MEDIA_STATE: 'media:state',

  // Whiteboard collaboration (Step 5)
  WHITEBOARD_STROKE: 'whiteboard:stroke',
  WHITEBOARD_CLEAR: 'whiteboard:clear',
  WHITEBOARD_REQUEST_SYNC: 'whiteboard:request-sync',
  WHITEBOARD_SYNC: 'whiteboard:sync',

  // Chat & Encrypted File sharing (Step 6)
  CHAT_MESSAGE: 'chat:message',
  FILE_SHARED: 'file:shared',

  // Errors
  APP_ERROR: 'app:error',
});
