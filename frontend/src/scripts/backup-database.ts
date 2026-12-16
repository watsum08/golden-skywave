import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { config, parse } from "dotenv";
import { Client } from "pg";
import { backupPhotoReferences, backUpIdPhotos, photoBackupStore, restoreIdPhotos, type PhotoReference } from "../lib/id-photo-backup";

config({ path: ".env.local", quiet: true });

function databaseUrl(value: string | undefined, label: string) {
  try {
    const url = new URL(value ?? "");
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.username || !url.password ||
        !/^\/[\w-]+$/.test(url.pathname)) throw new Error();
    return url;
  } catch {
    throw new Error(`Set a valid PostgreSQL URL for ${label}.`);
  }
}

function pgEnvironment(url: URL) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PGHOST: url.hostname,
    PGHOSTADDR: "",
    PGPORT: url.port || "5432",
    PGDATABASE: url.pathname.slice(1),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: url.searchParams.get("sslmode") ?? "disable",
    PGCHANNELBINDING: url.searchParams.get("channel_binding") ?? "prefer",
    PGCONNECT_TIMEOUT: "10",
  };
  delete env.PGSERVICE;
  delete env.DATABASE_URL;
  delete env.PMS_NEON_RECOVERY_URL;
  return env;
}

function pgTool(name: string, args: string[], url: URL) {
  const bin = process.env.PMS_POSTGRES_BIN_DIRECTORY?.trim();
  const executable = name + (process.platform === "win32" ? ".exe" : "");
  return new Promise<void>((resolve, reject) => {
    const child = spawn(bin ? path.join(bin, executable) : executable, args, {
      env: pgEnvironment(url), stdio: "ignore", windowsHide: true,
    });
    child.on("error", () => reject(new Error(`Could not start ${name}. Check PMS_POSTGRES_BIN_DIRECTORY.`)));
    child.on("close", code => code === 0 ? resolve() :
      reject(new Error(`${name} failed (exit ${code ?? "unknown"}). Check the database connection and permissions.`)));
  });
}

async function recoveryUrl() {
  const settings = await readFile(".env.recovery.local").catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error("Create .env.recovery.local with the dedicated Neon database URL.");
    throw error;
  });
  const recovery = databaseUrl(
    parse(settings).PMS_NEON_RECOVERY_URL,
    "PMS_NEON_RECOVERY_URL in .env.recovery.local",
  );
  if (!recovery.hostname.endsWith(".neon.tech") ||
      !["/gsw_pms_dev_recovery", "/recovery"].includes(recovery.pathname) ||
      !["require", "verify-ca", "verify-full"].includes(recovery.searchParams.get("sslmode") ?? "")) {
    throw new Error("Use a TLS-enabled Neon URL for the dedicated gsw_pms_dev_recovery or recovery database.");
  }
  recovery.hostname = recovery.hostname.replace(/-pooler(?=\.)/, "");
  return recovery;
}

async function backup() {
  const source = databaseUrl(process.env.DATABASE_URL, "DATABASE_URL");
  if (!["127.0.0.1", "localhost"].includes(source.hostname))
    throw new Error("The backup source must be the local PMS database on loopback.");

  const restorePhotos = process.argv.includes("--restore-photos");
  const pushToNeon = process.argv.includes("--neon");
  const photos = pushToNeon || restorePhotos ? await photoBackupStore() : null;
  if (restorePhotos && !photos) throw new Error("Configure the private R2 photo backup bucket first.");

  const local = new Client({ connectionString: source.href, connectionTimeoutMillis: 10_000 });
  await local.connect();
  try {
    const { rows } = await local.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(947718021) AS locked",
    );
    if (!rows[0]?.locked) throw new Error("A PMS database backup is already in progress.");
    if (restorePhotos && photos) {
      const summary = await restoreIdPhotos(photos, await backupPhotoReferences(local));
      console.log("Local photo recovery:", summary);
      if (summary.missing) throw new Error("Some saved photos did not have a backup in the recovery bucket.");
      return;
    }

    const folder = process.env.PMS_BACKUP_DIRECTORY?.trim();
    if (!folder || !path.isAbsolute(folder))
      throw new Error("Set PMS_BACKUP_DIRECTORY to a private absolute path outside the app.");
    const relative = path.relative(process.cwd(), path.resolve(folder));
    if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep))
      throw new Error("Keep database backups outside the app folder.");
    await mkdir(folder, { recursive: true });

    const timestamp = new Date().toISOString().replaceAll(":", "-");
    const archive = path.join(folder, `gsw-pms-${timestamp}-${randomUUID().slice(0, 8)}.dump`);
    const partial = archive + ".partial";
    let references: PhotoReference[] = [];
    try {
      const dumpArgs = ["--no-password", "--format=custom", "--schema=public", "--file", partial];
      if (photos) {
        await local.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const { rows: [{ snapshot }] } = await local.query<{ snapshot: string }>("SELECT pg_export_snapshot() AS snapshot");
        references = await backupPhotoReferences(local);
        dumpArgs.push("--snapshot", snapshot);
      }
      await pgTool("pg_dump", dumpArgs, source);
      if (photos) await local.query("COMMIT");
      await pgTool("pg_restore", ["--list", partial], source);
      await rename(partial, archive);
    } finally {
      await rm(partial, { force: true });
    }
    console.log("Local database snapshot saved and readable:", archive);

    if (pushToNeon) {
      try {
        const recovery = await recoveryUrl();
        if (photos) console.log("Encrypted ID photo backup:", await backUpIdPhotos(photos, references));
        else console.log("Photo backup bucket is unconfigured. This snapshot covers the database.");
        await pgTool("pg_restore", [
          "--no-password", "--dbname", recovery.pathname.slice(1), "--clean", "--if-exists",
          "--no-owner", "--no-privileges", "--single-transaction", "--exit-on-error", archive,
        ], recovery);
        console.log("Neon recovery database refreshed from the local snapshot.");
      } catch (error) {
        console.error("Cloud recovery refresh did not complete. The local database snapshot is still available.");
        throw error;
      }
    }
  } finally {
    await local.end();
  }
}

backup().catch(error => {
  console.error(error instanceof Error ? error.message : "PMS database backup failed.");
  process.exitCode = 1;
});
