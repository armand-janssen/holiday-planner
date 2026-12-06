import { expect, test } from "vitest";
import { isWebUrl } from "./index.ts";

test.each([
  "https://example.com",
  "http://example.com/a?b=c#d",
  "HTTPS://Example.com/Museum",
  "https://user@example.com:8443/pad",
  "http://localhost:3000",
  "https://voorbeeld.nl/één twee",
])("%s is an absolute http or https address", (url) => {
  expect(isWebUrl(url)).toBe(true);
});

test.each([
  "",
  "example.com",
  "www.example.com/museum",
  "/museum",
  "museum.html",
  "//example.com",
  "javascript:alert(1)",
  "JaVaScRiPt:alert(1)",
  "java\nscript:alert(1)",
  " javascript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:msgbox(1)",
  "file:///etc/passwd",
  "ftp://example.com",
  "mailto:a@example.com",
  "http:example.com",
  "https:/example.com",
  "http://",
  "https://exa mple.com",
  " https://example.com",
  "javascript://example.com/%0aalert(1)",
])("%j is not", (url) => {
  expect(isWebUrl(url)).toBe(false);
});
