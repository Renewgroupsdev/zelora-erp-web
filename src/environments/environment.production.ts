// PRODUCTION environment

export const environment = {
  production: true,
  envName: 'production',

  apiBaseUrl: 'https://crm.renewhairandskincare.com/api/',
  disableDevTools: false,
  rememberMeKey: 'zelora_remember_me',

  /** Laravel Reverb (WebSockets) - live telephony events. Same app key as REVERB_APP_KEY in the backend .env (public;
   *  the secret stays on the server). Unreachable = the app keeps polling the API. */
  reverb: {
    key: "idd8qmlzp4wkqbartpuf",
    host: "crm.renewhairandskincare.com",
    port: 6001,
    scheme: "https" as "http" | "https",
  },

  /** Live events (calls, leads, bell, sidebar permissions): 'reverb' = Laravel Reverb WebSockets, 'firebase' = Firebase Realtime
   *  Database (hosting that cannot keep a WebSocket server running). Backend: BROADCAST_CONNECTION in .env must match. */
  realtime: 'firebase' as 'reverb' | 'firebase',
  /** Firebase web config (Project settings -> Your apps; public values). Used only when realtime is 'firebase'. */
  firebase: {
    apiKey: 'AIzaSyB8pXGIRQCX6dIVtXFNU5LkETi_ZwAgRWE',
    authDomain: 'renew-groups.firebaseapp.com',
    databaseURL: 'https://renew-groups-default-rtdb.firebaseio.com',
    projectId: 'renew-groups',
    appId: '1:786966762728:web:e0d5484d199e9be902255d',
  },
};
