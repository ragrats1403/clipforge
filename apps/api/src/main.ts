import "reflect-metadata";
import "@clip/config/load-repository-env";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./module.js";
import { loadConfig } from "@clip/config";
import { DomainErrorFilter } from "./domain-error.filter.js";

const config = loadConfig();
const app = await NestFactory.create(AppModule, {
  bodyParser: true,
  rawBody: true
});
if (config.TRUST_PROXY)
  app.getHttpAdapter().getInstance().set("trust proxy", 1);
app.enableCors({ origin: config.WEB_ORIGIN, credentials: true });
app.useGlobalPipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true
  })
);
app.useGlobalFilters(new DomainErrorFilter());
const document = SwaggerModule.createDocument(
  app,
  new DocumentBuilder()
    .setTitle("Clip Platform Phase 2B")
    .setVersion("2.1.0")
    .build()
);
SwaggerModule.setup("openapi", app, document);
await app.listen(config.API_PORT, config.API_HOST);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stdout.write(
    `${JSON.stringify({ level: "info", event: "api.shutdown", signal })}\n`
  );
  const deadline = setTimeout(
    () => process.exit(1),
    config.SHUTDOWN_GRACE_PERIOD_MS
  );
  deadline.unref();
  await app.close();
  clearTimeout(deadline);
  process.exit(0);
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
