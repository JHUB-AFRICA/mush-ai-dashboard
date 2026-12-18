export const environment = {
  production: false,
  // Relative path in dev is proxied to the local API on 127.0.0.1:5001 by proxy.conf.json
  apiBase: '',
  // TEMPORARY: authentication bypassed — dashboard is open without login.
  // Set to true (and AUTH_REQUIRED=true on the API) to re-enable auth.
  authEnabled: false,
};
