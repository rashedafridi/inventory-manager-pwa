export interface Env {
  FIREBASE_PROJECT_ID: string;
  FIREBASE_CLIENT_EMAIL: string;
  FIREBASE_PRIVATE_KEY: string;
  RESEND_API_KEY: string;
  EMAIL_FROM: string;
  APP_BASE_URL: string;
  BUSINESS_TIME_ZONE: string;
  FCM_PROJECT_ID?: string;
  MAX_BATCHES_PER_RUN?: string;
  FIRESTORE_EMULATOR_HOST?: string;
  PROVIDER?: string;
  CLOUDFLARE_EMAIL?: string;

}

export type JsonMap = Record<string, unknown>;
