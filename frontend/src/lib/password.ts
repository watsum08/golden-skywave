import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const validPassword = (password: string) =>
  password.trim().length >= 15 && password.length <= 256;

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function hashPassword(password: string) {
  if (!validPassword(password)) throw new Error("Use 15–256 characters.");
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return ["scrypt-v1", salt.toString("hex"), key.toString("hex")].join("$");
}

export async function verifyPassword(password: string, stored: string | null) {
  const match = /^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(stored ?? "");
  const key = await derive(password.slice(0, 256), match ? Buffer.from(match[1], "hex") : Buffer.alloc(16));
  return !!match && password.length <= 256 && timingSafeEqual(key, Buffer.from(match[2], "hex"));
}
