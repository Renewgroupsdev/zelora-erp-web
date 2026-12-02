export const environment = {
  production: false,
  envName: 'local',

  apiBaseUrl: `http://192.168.0.228:8000/api/`,
  disableDevTools: false,
  rememberMeKey: 'remember_me',

  /** Laravel Reverb (WebSockets) - live telephony events. Set key to REVERB_APP_KEY from the local backend .env;
   *  left empty, the socket stays off and the app keeps polling the API. */
  reverb: {
    key: 'fjdkm5v7qbajl51kauzd',
    host: '192.168.0.228',
    // The app is served over https (cert.pem), so the socket must be wss://. It goes through the local proxy on 6001
    // (zelora-ERP-Backend/dev/reverb-proxy/start.bat), which forwards to Reverb on ws://127.0.0.1:8080.
    port: 6001,
    scheme: 'https' as 'http' | 'https',
  },
};


