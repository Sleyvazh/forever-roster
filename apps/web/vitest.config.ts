import { defineConfig } from "vitest/config";

// Tests unitaires des fonctions pures du site (src/**/*.test.ts) ; sans les greffons de vite.config.ts (archive de l'addon)
export default defineConfig({ test: { include: ["src/**/*.test.ts"] } });
