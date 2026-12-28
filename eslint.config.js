import next from "eslint-config-next/core-web-vitals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/node_modules/", "**/.next/", "**/next-env.d.ts", "**/playwright-report/", "**/test-results/"] },
  ...tseslint.configs.recommended,
  // The Next.js rules (React, hooks, accessibility) apply to the web app only. Its plugins for react,
  // import and jsx-a11y do not name ESLint 10 as supported yet, so npm can warn about them.
  ...next.map((config) => ({
    ...config,
    files: ["web/**/*.{ts,tsx}"],
    settings: { ...config.settings, next: { rootDir: "web" } },
  })),
  {
    files: ["web/**/*.tsx"],
    ignores: ["web/src/components/button.tsx", "web/src/components/native-select.tsx", "web/src/components/tabs.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@chakra-ui/react",
              importNames: ["Button", "IconButton", "CloseButton", "NativeSelect", "Tabs"],
              message:
                "Use Button from web/src/components/button.tsx, NativeSelect from web/src/components/native-select.tsx or Tabs from web/src/components/tabs.tsx: they cannot be used before the page is ready.",
            },
          ],
        },
      ],
    },
  },
);
