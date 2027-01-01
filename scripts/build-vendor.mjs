// Bundles the two browser libraries into public/vendor/ so the app doesn't
// depend on a CDN. Re-run after upgrading either package: npm run build:vendor
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const libs = {
  "supabase-js": `export { createClient } from "@supabase/supabase-js";`,
  rrule: `export { RRule, rrulestr } from "rrule";`,
};
for (const [name, contents] of Object.entries(libs)) {
  await build({
    stdin: { contents, resolveDir: root },
    bundle: true, minify: true, format: "esm", platform: "browser", target: "es2020",
    outfile: `${root}public/vendor/${name}.js`, logLevel: "info",
  });
}
