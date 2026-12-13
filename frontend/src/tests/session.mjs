import { createRequire } from "node:module";
import { createHash } from "node:crypto";
const require = createRequire(import.meta.url);

export function mockSession(db) {
  const token = "f".repeat(64);
  const jar = new Map([["gsw-session", token]]);
  require("next/headers").cookies = async () => ({
    get: name => jar.has(name) ? { value: jar.get(name) } : undefined,
    set: (name, value) => jar.set(name, value),
    delete: name => jar.delete(name),
  });
  require("next/cache").revalidatePath = () => {};
  const events = [];
  db.staffEvent = {
    create: ({ data }) => { events.push(data); return data; },
    findUnique: ({ where }) => events.find(event =>
      Object.entries(where).every(([key, value]) => event[key] === value)) ?? null,
  };
  db.staffSession = { findUnique: ({ where }) => {
    if (where.tokenHash !== createHash("sha256").update(token).digest("hex")) return null;
    return { user: { active: true, mustChangePassword: false, ...db.user.findUnique() },
      expiresAt: new Date(Date.now() + 60000), lastActive: new Date() };
  } };
  return { jar, events };
}
