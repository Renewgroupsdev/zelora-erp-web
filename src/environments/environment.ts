export const environment = {
  production: false,
  envName: 'local',

<<<<<<< HEAD
  apiBaseUrl: `http://192.168.0.242:8000/api/`,
=======
  apiBaseUrl: `http://192.168.0.229:8000/api/`,
>>>>>>> sathya
  disableDevTools: false,
  rememberMeKey: 'remember_me',

  /** Laravel Reverb (WebSockets) - live telephony events. Set key to REVERB_APP_KEY from the local backend .env;
   *  left empty, the socket stays off and the app keeps polling the API. */
  reverb: {
    key: 'fjdkm5v7qbajl51kauzd',
<<<<<<< HEAD
    host: '192.168.0.242',
=======
    host: '192.168.0.229',
>>>>>>> sathya
    // The app is served over https (cert.pem), so the socket must be wss://. It goes through the local proxy on 6001
    // (zelora-ERP-Backend/dev/reverb-proxy/start.bat), which forwards to Reverb on ws://127.0.0.1:8080.
    port: 6001,
    scheme: 'https' as 'http' | 'https',
  },

  /** Live signals (bell, sidebar permissions): 'reverb' = Laravel Reverb WebSockets, 'firebase' = Firebase Realtime Database
   *  (hosting that cannot keep a WebSocket server running). Backend: REALTIME_DRIVER in .env must match. */
  realtime: 'reverb' as 'reverb' | 'firebase',
  /** Firebase web config (Project settings -> Your apps; public values). Used only when realtime is 'firebase'. */
  firebase: {
    apiKey: '',
    authDomain: '',
    databaseURL: '',
    projectId: '',
    appId: '',
  },
};
