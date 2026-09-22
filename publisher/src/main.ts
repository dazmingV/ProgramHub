#!/usr/bin/env node

import { loadPublisherConfig } from "./config.js";

const usage = `ProgramHub publisher foundation

Usage:
  program-hub-publisher --check-config

The G1 command validates non-secret configuration only. SVN scanning and
publishing are implemented and accepted in G4.`;

const main = (): void => {
  const command = process.argv[2];
  if (command === "--check-config") {
    const config = loadPublisherConfig(process.env);
    console.log(
      JSON.stringify({
        ok: true,
        baseUrl: config.baseUrl.origin,
        repositoryId: config.repositoryId,
        svnWorkingCopy: config.svnWorkingCopy,
        credentialReference: `${config.credentialService}/${config.credentialAccount}`,
      }),
    );
    return;
  }

  console.log(usage);
  if (command && command !== "--help" && command !== "-h") {
    process.exitCode = 2;
  }
};

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : "Unknown configuration error";
  console.error(message);
  process.exitCode = 1;
}
