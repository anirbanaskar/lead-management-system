import bcrypt from "bcryptjs";

// bcryptjs is pure JS: no native build on Hostinger shared hosting. Cost 12 ≈ 250 ms per hash.
const COST = 12;

export { PASSWORD_MIN_LENGTH } from "@/lib/auth/password-rules";

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}

// Compared against when the email is unknown, so response time doesn't reveal which emails exist.
let dummyHash: Promise<string> | undefined;

export async function verifyPassword(plain: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash) {
    await bcrypt.compare(plain, await (dummyHash ??= bcrypt.hash("not-a-real-password", COST)));
    return false;
  }
  return bcrypt.compare(plain, hash);
}
