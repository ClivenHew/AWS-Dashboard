// Where the backend lives.
// - Opened from the backend itself (local run.ps1, or the Lightsail server): same origin, so "".
// - Opened from AWS Amplify (*.amplifyapp.com): the Lightsail backend's https address below.
const AWS_BACKEND = ""; // set during AWS setup, e.g. "https://13-55-1-2.sslip.io"

window.FIELD_OPS_CONFIG = {
  apiBase: location.hostname.endsWith(".amplifyapp.com") ? AWS_BACKEND : "",
};
