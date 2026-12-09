import { expect, test } from "bun:test";
import { errorFields } from "./logger";

test("errorFields keeps message and stack of an Error", () => {
  const fields = errorFields(new Error("boom"));
  expect(fields.error).toBe("boom");
  expect(fields.stack).toContain("boom");
});

test("errorFields turns a non-Error into a string", () => {
  expect(errorFields("boom")).toEqual({ error: "boom" });
});
