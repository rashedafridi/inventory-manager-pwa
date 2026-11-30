export const log = {
  isDev: process.env.NEXT_PUBLIC_ENABLE_LOGS === 'true', // Set to false in production to disable logs

  log(...args: unknown[]) {
    if (this.isDev) {
      console.log(`[LOG ${new Date().toISOString()}]:`, ...args);
    }
  },

  warn(...args: unknown[]) {
    if (this.isDev) {
      console.warn(`[WARN ${new Date().toISOString()}]:`, ...args);
    }
  },

  error(...args: unknown[]) {
    // Usually keep errors enabled even in production
    if (this.isDev) {
    console.error(`[ERROR ${new Date().toISOString()}]:`, ...args);
    }
  }
};

// Usage
// log.log("User signed in", { id: 42 });
// log.warn("API response was slow");
// log.error("Failed to fetch data");
