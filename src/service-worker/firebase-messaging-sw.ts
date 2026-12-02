importScripts(
  "https://www.gstatic.com/firebasejs/13.2.0/firebase-app-compat.js",
);

importScripts(
  "https://www.gstatic.com/firebasejs/13.2.0/firebase-messaging-compat.js",
);

firebase.initializeApp({
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  console.log('payload :>> ', payload);
  const data = payload?.data || {};

  const title =
    typeof data.title === "string"
      ? data.title.slice(0, 120)
      : "Inventory Manager";

  const options = {
    body:
      typeof data.body === "string"
        ? data.body.slice(0, 240)
        : "You have a new inventory notification.",

    icon: "/icon/web-app-manifest-192x192.png",
    badge: "/icon/web-app-manifest-192x192.png",

    tag:
      typeof data.notificationId === "string"
        ? data.notificationId.slice(0, 100)
        : undefined,

    data: {
      destinationUrl:
        typeof data.destinationUrl === "string"
          ? data.destinationUrl
          : "/notifications",

      notificationId: data.notificationId,
    },
  };

  return self.registration.showNotification(title, options);
});
