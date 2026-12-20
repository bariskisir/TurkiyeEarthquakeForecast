/**
 * @fileoverview ESLint flat configuration using Next.js Core Web Vitals rules while
 * excluding archived sources, generated output, and immutable data bundles.
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const nextCoreWebVitals = require("eslint-config-next/core-web-vitals");

const config = [
  {
    ignores: ["old/**", ".next/**", "node_modules/**", "data/**", "articles/**", "images/**", "latex/**", "coverage/**"],
  },
  ...nextCoreWebVitals,
  {
    rules: {
      "react-hooks/set-state-in-effect": "off",
    },
  },
];

export default config;
