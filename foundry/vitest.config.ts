import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // server.ts is the process entrypoint (starts Fastify, binds ports);
      // it is exercised by running the app, not by unit tests.
      // src/generated/** is Prisma's auto-generated client code (produced by
      // `prisma generate` from prisma/schema.prisma); it is third-party
      // generated code we don't own, write, or unit test directly.
      // runnerTypes.ts contains only `export interface` type declarations;
      // TypeScript erases these at compile time, so there is no runtime
      // behavior to exercise and nothing a test could assert against.
      exclude: ["src/server.ts", "src/generated/**", "src/runtime/runnerTypes.ts"],
      reporter: ["text", "json-summary", "html"],
      reportsDirectory: "coverage",
    },
  },
});
