// OAuth web client ID of the Google Cloud project (public; not a secret).
// Leave empty to run without Google Drive. See docs/google-drive.md.
export const GOOGLE_CLIENT_ID = "335592551980-1oot3lmd0b3qp3hc3o21meg5gm1e80ql.apps.googleusercontent.com";
// Google Picker, needed to open experiments that other people share through Drive (public values, not secrets):
// a browser API key restricted to the HTTP referrers of the app and to the Google Picker API, and the Cloud
// project number (the "app ID"). Leave either empty to hide opening shared experiments. See docs/google-drive.md.
export const PICKER_API_KEY = "AIzaSyDy_-NN-rIJmpWnx5aPjtdoasTkXPQdoEg";
export const GOOGLE_APP_ID = "335592551980"; // = the number at the start of GOOGLE_CLIENT_ID
export const DEFAULT_PLATE_DIAMETER_MM = 90;
