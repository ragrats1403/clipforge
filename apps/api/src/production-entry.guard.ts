import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable
} from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import { DomainError } from "@clip/shared";
@Injectable()
export class ProductionEntryGuard implements CanActivate {
  constructor(@Inject("CONFIG") private readonly config: AppConfig) {}
  canActivate(context: ExecutionContext) {
    if (this.config.AUTH_MODE !== "session") return true;
    const request = context
      .switchToHttp()
      .getRequest<{ method: string; path: string }>();
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return true;
    if (
      request.method === "POST" &&
      ["/admin/login", "/admin/verify-2fa"].includes(request.path)
    )
      return true;
    if (
      [
        "/auth/",
        "/billing/",
        "/workspaces",
        "/projects",
        "/media/",
        "/project-workflow-clips/",
        "/clip-edit-revisions/"
      ].some(prefix => request.path.startsWith(prefix))
    )
      return true;
    throw new DomainError(
      "DIRECT_PIPELINE_ENTRY_DISABLED",
      "Direct pipeline execution is unavailable in production mode",
      404
    );
  }
}
