export const APP_BASE_URL = process.env.APP_BASE_URL || "https://lepharosmartinc.co.za";

/** Every web origin the app is served from. Add new hosts here only. */
export const WEB_ORIGINS = [
  "http://localhost:5173",
  "http://localhost:5182",
  "https://lepharosmartinc.co.za",
  "https://www.lepharosmartinc.co.za",
  "https://oauth.lepharosmartinc.co.za",
  "https://lepharo-smart-incubation-system-two.vercel.app",
];

/** For hand-rolled onRequest CORS checks. */
export const ALLOW_ORIGINS = new Set(WEB_ORIGINS);

/** For onCall({ cors }) options. */
export const CALLABLE_CORS: string[] = [...WEB_ORIGINS];

export const DEFAULT_PASSWORD = "Password@1";
