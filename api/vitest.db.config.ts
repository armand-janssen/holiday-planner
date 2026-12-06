import { defineConfig } from "vitest/config";

// The tests that need a real PostgreSQL: the database of the test stack (npm run test:db).
export default defineConfig({ test: { include: ["src/**/*.dbtest.ts"] } });
