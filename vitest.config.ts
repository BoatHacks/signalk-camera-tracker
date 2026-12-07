import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Hardware test files share one camera and must not move it at once.
    fileParallelism: process.env.CAMERA_HW !== "1",
  },
});
