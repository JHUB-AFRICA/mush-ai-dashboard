export const environment = {
  production: true,
  // Relative path: Nginx proxies /api and /health to the backend container
  apiBase: '',
  // TEMPORARY: authentication bypassed — dashboard is open without login.
  // Set to true (and AUTH_REQUIRED=true on the API) to re-enable auth.
  authEnabled: false,
};
