#!/usr/bin/env node
import { Command } from "commander";
import spawn from "cross-spawn";
import * as fs from "node:fs";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { ReadableStream } from "node:stream/web";
import path from "path";
import yauzl from "yauzl";

import config from "@src/config.json";

const templateUrl = config.templateUrl;

const program = new Command();

program.requiredOption("-n, --name <string>", "The name of the project");
program.requiredOption(
  "-g, --graphqlUrl <string>",
  "The HTTP endpoint of the GraphQL API",
);
program.requiredOption(
  "-w, --graphqlWsUrl <string>",
  "The WebSocket endpoint of the GraphQL API",
);

program.parse();

const options = program.opts();
const projectName = options.name;
const graphqlUrl = options.graphqlUrl;
const graphqlWsUrl = options.graphqlWsUrl;

const currentDir = process.cwd();
const projectDir = path.resolve(currentDir, projectName);
const zipPath = path.join(projectDir, "template.zip");
const envFilePath = path.join(projectDir, ".env");
const envExampleFilePath = path.join(projectDir, ".env.example");

function getDownloadedFilePath(fileName: string): string {
  return fileName.slice(fileName.indexOf("/"));
}

(async () => {
  fs.mkdirSync(projectDir);

  const stream = fs.createWriteStream(zipPath);
  const { body } = await fetch(templateUrl);
  await finished(Readable.fromWeb(body as ReadableStream).pipe(stream));

  const unzipDir = projectDir;

  await new Promise((resolve) => {
    yauzl.open(
      zipPath,
      { lazyEntries: true, decodeStrings: true, autoClose: true },
      (err, zipfile) => {
        if (err) {
          console.log("Zip file failed to open");
          throw err;
        }

        zipfile.readEntry();

        zipfile.on("end", () => {
          resolve(null);
        });

        zipfile.on("entry", function (entry) {
          if (/\/$/.test(entry.fileName)) {
            const dir = path.join(
              unzipDir,
              getDownloadedFilePath(entry.fileName),
            );
            console.log("Creating directory:", dir);
            fs.mkdirSync(dir, {
              recursive: true,
            });
            zipfile.readEntry();
          } else {
            zipfile.openReadStream(entry, function (streamErr, readStream) {
              if (streamErr) {
                console.log("Zip file stream error");
                throw streamErr;
              }
              readStream.on("end", function () {
                zipfile.readEntry();
              });

              const filePath = path.join(
                unzipDir,
                getDownloadedFilePath(entry.fileName),
              );

              console.log("Creating file:", filePath);

              const writeStream = fs.createWriteStream(filePath);

              readStream.pipe(writeStream);
            });
          }
        });
      },
    );
  });

  fs.rmSync(zipPath);

  // Recursively replace {{projectName}} in all files
  function replaceInFile(filePath: string): void {
    try {
      const content = fs.readFileSync(filePath, "utf-8");
      const updatedContent = content.replaceAll("{{projectName}}", projectName);

      if (content !== updatedContent) {
        fs.writeFileSync(filePath, updatedContent, "utf-8");
        console.log(`Updated: ${filePath}`);
      }
    } catch (err) {
      // Skip binary files or files that can't be read as text
    }
  }

  function walkDirectory(dir: string): void {
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);

      // Skip node_modules and hidden directories
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) {
          continue;
        }
        walkDirectory(fullPath);
      } else if (entry.isFile()) {
        // Skip binary files and lock files
        const skipExtensions = [
          ".png",
          ".jpg",
          ".jpeg",
          ".gif",
          ".ico",
          ".svg",
          ".woff",
          ".woff2",
          ".ttf",
          ".eot",
          ".zip",
          ".tar",
          ".gz",
        ];
        const skipFiles = ["package-lock.json", "yarn.lock", "pnpm-lock.yaml"];

        const ext = path.extname(entry.name).toLowerCase();
        if (!skipExtensions.includes(ext) && !skipFiles.includes(entry.name)) {
          replaceInFile(fullPath);
        }
      }
    }
  }

  console.log("Replacing {{projectName}} in all files...");
  walkDirectory(projectDir);

  fs.writeFileSync(
    envFilePath,
    `VITE_GRAPH_API_URL=${graphqlUrl}
VITE_GRAPH_API_WS_URL=${graphqlWsUrl}
`,
  );

  fs.writeFileSync(
    envExampleFilePath,
    `VITE_GRAPH_API_URL=https://api.example.com/graphql
VITE_GRAPH_API_WS_URL=wss://api.example.com/graphql
`,
  );

  const runInDirectory = (...commands: Array<string>) => {
    spawn.sync(commands[0], commands.slice(1), {
      stdio: "inherit",
      cwd: projectDir,
    });
  };

  runInDirectory("git", "init");
  runInDirectory("npm", "install");
  runInDirectory("npm", "run", "prettier");
  runInDirectory("git", "add", ".");
  runInDirectory("git", "commit", "-m", "Initial commit");

  console.log(`Project created in ${projectDir}`);
})().then(() => {
  process.exit(0);
});
