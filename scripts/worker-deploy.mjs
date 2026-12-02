import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

function run(command, options = {}) {
  console.log(`\n> ${command}`);
  return execSync(command, { stdio: "inherit", ...options });
}

function checkCloudflareLogin() {
  console.log("1. Checking Cloudflare authentication...");
  try {
    const response = run("npx wrangler whoami", {
      stdio: "pipe",
      encoding: "utf8",
    });
    if(response.includes("You are not authenticated")){
      console.log(response);
      throw new Error("You are not authenticated")
    }
    console.log("Authenticated with Cloudflare.... ", response);
  } catch {
    //Getting User settings...
    // You are not authenticated. Please run `wrangler login`.
    // To deploy without logging in, run a command like `wrangler deploy --temporary` to use a temporary preview account.
    console.log("Not logged in. Launching Cloudflare login...");
    run("npx wrangler login");
  }
}

function deploySecrets(secretFilePath, wranglerConfigPath, label) {
  const fullSecretPath = path.resolve(secretFilePath);
  if (!existsSync(fullSecretPath)) {
    console.log(`Skipping secrets for ${label}: ${secretFilePath} not found.`);
    return;
  }

  console.log(`\n2. Uploading secrets for ${label} from ${secretFilePath}...`);
  run(
    `npx wrangler secret bulk "${fullSecretPath}" -c "${wranglerConfigPath}"`,
  );
}

const deploySource = [
  {
    label: "R2-upload",
    secretFilePath: "worker/R2-upload/.env.production",
    wranglerConfigPath: "worker/R2-upload/wrangler.jsonc",
  },
  {
    label: "notifications",
    secretFilePath: "worker/notifications/.env.production",
    wranglerConfigPath: "worker/notifications/wrangler.toml",
  },
];

async function main() {
  try {
    // Step 1: Verify Cloudflare login
    checkCloudflareLogin();
    // return;
    deploySource.forEach((source) => {
      // Step 2: Sync secrets for both Workers
      deploySecrets(
        source.secretFilePath,
        source.wranglerConfigPath,
        source.label,
      );

      // Step 3: Deploy auxiliary Worker first (so Service Binding target exists)
      console.log("\n3. Deploying auxiliary Worker ", source.label);
      run(`npx wrangler deploy -c ${source.wranglerConfigPath}`);

      // not using for this project
      // Step 4: Build and deploy Next.js OpenNext app
      // console.log("\n4. Building and deploying Next.js monolith...");
      // run("npx opennextjs-cloudflare build");
      // run("npx opennextjs-cloudflare deploy");
    });

    console.log("\nDeployment complete!");
  } catch (error) {
    console.error("\nDeployment failed:", error.message);
    process.exit(1);
  }
}

main();
