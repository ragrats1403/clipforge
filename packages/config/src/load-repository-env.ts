import { existsSync } from "node:fs";
import { dirname, join, parse } from "node:path";
import { config } from "dotenv";

let directory = process.cwd();
while (true) {
  const candidate = join(directory, ".env");
  if (existsSync(candidate)) {
    config({ path: candidate, quiet: true });
    break;
  }
  const parent = dirname(directory);
  if (parent === directory || directory === parse(directory).root) break;
  directory = parent;
}
