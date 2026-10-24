import { expect, test } from "vitest";
import { normalizeDatabaseDsn } from "./databaseDsn";

test("PostgreSQL sslmode is moved to the explicit TLS control", () => {
  const base = "postgresql://reader:example@127.0.0.1:15432/workanything_demo";
  for (const [mode, tls] of Object.entries({
    disable: "disabled",
    require: "required",
    "verify-ca": "verifyCa",
    "verify-full": "verifyFull",
  })) {
    expect(normalizeDatabaseDsn(`${base}?sslmode=${mode}`, "postgres")).toEqual(
      { dsn: base, tls },
    );
  }
  expect(normalizeDatabaseDsn(` ${base} `, "postgres")).toEqual({ dsn: base });
});

test("unsupported options and ambiguous TLS never reach the device or expose credentials", () => {
  for (const query of [
    "options=secret",
    "sslmode=prefer",
    "sslmode=constructor",
    "sslmode=toString",
    "sslmode=disable&sslmode=require",
    "sslmode=disable&application_name=secret",
  ]) {
    try {
      normalizeDatabaseDsn(
        `postgresql://reader:private-password@localhost/db?${query}`,
        "postgres",
      );
      throw new Error("Expected rejection");
    } catch (error) {
      expect(String(error)).not.toContain("private-password");
      expect(String(error)).not.toContain("Expected rejection");
    }
  }
  expect(() =>
    normalizeDatabaseDsn(
      "mysql://reader:example@localhost/db?sslmode=disable",
      "mysql",
    ),
  ).toThrow();
  expect(() =>
    normalizeDatabaseDsn("mysql://localhost/db", "postgres"),
  ).toThrow();
});
