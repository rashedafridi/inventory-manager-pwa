import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || ""; // Optional: set default project ID here

function run(command) {
  console.log(`\n> ${command}`);
  execSync(command, { stdio: "inherit" });
}

function checkFirebaseLogin() {
  console.log("1. Checking Firebase authentication...");
  try {
    execSync("npx firebase login:list", { stdio: "pipe" });
    console.log("Authenticated with Firebase.");
  } catch {
    console.log("Not logged in. Launching Firebase login...");
    run("npx firebase login");
  }
}

function deployFirebaseSecrets(envFilePath) {
  const fullPath = path.resolve(envFilePath);
  if (!existsSync(fullPath)) {
    console.log(`Skipping Firebase secrets: ${envFilePath} not found.`);
    return;
  }

  console.log(`\n2. Syncing secrets from ${envFilePath} to Firebase Secret Manager...`);
  const content = readFileSync(fullPath, "utf-8");
  const lines = content
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));

  for (const line of lines) {
    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, "");

    if (!key) continue;

    console.log(`Setting secret: ${key}`);
    const projectFlag = PROJECT_ID ? `--project "${PROJECT_ID}"` : "";
    execSync(`npx firebase functions:secrets:set ${key} ${projectFlag} --force`, {
      input: value,
      stdio: ["pipe", "inherit", "inherit"],
    });
  }
}

async function main() {
  try {
    const projectFlag = PROJECT_ID ? `--project "${PROJECT_ID}"` : "";

    // Step 1: Verify Firebase login
    checkFirebaseLogin();
    // return
    // Step 2: Sync secrets (used by Cloud Functions / Firebase App Hosting)
    // Note: Client-side NEXT_PUBLIC_ vars are baked in during the frontend build step below
    
    // not require for now as using cloudflare worker
    console.log("\n2. Sync secrets disable as not using Cloud Functions / Firebase App Hosting");
    // deployFirebaseSecrets(".env.production"); 

    // Step 3: Build the frontend page
    console.log("\n3. Building frontend application using ...");
    run("npm run build");

    // Step 4: Deploy Firestore rules, Firestore indexes, and Frontend Hosting
    console.log("\n4. Deploying Firestore rules, indexes, and frontend hosting...");
    run(`npx firebase deploy --only firestore:rules ${projectFlag}`);
    run(`npx firebase deploy --only firestore:indexe ${projectFlag}`);
    // run(`npx firebase deploy --only storage:rules ${projectFlag}`); // not using for now
    run(`npx firebase deploy --only hosting ${projectFlag}`);

    console.log("\nFirebase deployment complete!");
  } catch (error) {
    console.error("\nFirebase deployment failed:", error.message);
    process.exit(1);
  }
}

main();
