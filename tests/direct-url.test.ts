import { describe, expect, it } from "vitest";
import { directDatabaseUrl } from "@/lib/db/direct-url";

describe("directDatabaseUrl", () => {
  it("drops -pooler from a Neon host, keeping everything else", () => {
    expect(
      directDatabaseUrl(
        "postgresql://u:p@ep-odd-mountain-123-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
      ),
    ).toBe("postgresql://u:p@ep-odd-mountain-123.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require");
  });

  it("leaves direct Neon URLs and other hosts alone", () => {
    const direct = "postgresql://u:p@ep-odd-mountain-123.c-5.ap-southeast-1.aws.neon.tech/neondb";
    expect(directDatabaseUrl(direct)).toBe(direct);
    expect(directDatabaseUrl("postgresql://u:p@db-pooler.example.com/x")).toBe(
      "postgresql://u:p@db-pooler.example.com/x",
    );
    expect(directDatabaseUrl("not a url")).toBe("not a url");
  });
});
