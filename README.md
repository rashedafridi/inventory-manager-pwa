# Building a robust, offline-first Product Stock Management PWA App

## Technology Stack

<p align="center">
 <img src="https://go-skill-icons.vercel.app/api/icons?i=nextjs,firebase,workers,cloudflare,pwa,git" alt="html5-qrcode" />

</p>

| Technology               | Responsibility                                      |
| ------------------------ | --------------------------------------------------- |
| Next.js                  | UI, routing, static generation                      |
| Dexie.js                 | Local database and offline operations               |
| Firebase                 | Auth User authentication                            |
| Firestore                | Cloud database                                      |
| html5-qrcode             | Barcode/QR scanning                                 |
| Image compression        | Reduce product image size                           |
| Service Worker           | Caching, push notifications, background sync        |
| Cloudflare Workers       | Expiry checks and email notifications, R2 for image |
| Firebase Cloud Messaging | Web push notifications                              |

## UI preview

<p align="center">
  <img src="./asset/PC.png"  width="70%" alt="PC Dashbord" >
  <img src="./asset/SP.png"  width="25%" alt="mobile Dashbord" >
</p>

## Getting Started

First, run the development server:

```bash
npm run dev
```

```bash
// to use firebase emulator
npx firebase emulators:start --only auth,firestore,storage --import=./emulator-data --export-on-exit --project <project>
```

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More about Next.js

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy firebase and cloudflare worker

create require firebase and cloudflare resource first, update the `.env.production` before Deploying.

```bash
npm run deploy:prod
```
