import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable
} from "@nestjs/common";
import type { AppConfig } from "@clip/config";
import { DomainError } from "@clip/shared";
import type { Request } from "express";
import { AuthService } from "./auth.service.js";

export interface Principal {
  externalUserId: string;
  workspaceId: string;
  userId?: string;
  sessionId?: string;
  assurance?: string;
  isSystemAdmin?: boolean;
}
export interface AuthenticatedRequest extends Request {
  principal: Principal;
  authToken?: string;
}

export function readCookie(request: Request, name: string): string | undefined {
  const source = request.headers.cookie;
  if (!source) return undefined;
  for (const part of source.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name)
      return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}
export function requireTrustedOrigin(
  request: Request,
  config: AppConfig
): void {
  if (
    !["POST", "PUT", "PATCH", "DELETE"].includes(request.method.toUpperCase())
  )
    return;
  const origin = request.header("origin");
  if (origin !== config.WEB_ORIGIN)
    throw new DomainError(
      "CSRF_REJECTED",
      "Request origin is not trusted",
      403
    );
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject(AuthService) private readonly auth: AuthService
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (this.config.AUTH_MODE === "dev") {
      if (
        !this.config.DEV_AUTH_ENABLED ||
        this.config.NODE_ENV === "production"
      )
        throw new DomainError(
          "AUTHENTICATION_REQUIRED",
          "Authentication required",
          401
        );
      const externalUserId = request.header("x-dev-user-id");
      if (!externalUserId)
        throw new DomainError(
          "AUTHENTICATION_REQUIRED",
          "Authentication required",
          401
        );
      request.principal = {
        externalUserId,
        workspaceId: request.header("x-workspace-id") ?? ""
      };
      return true;
    }
    requireTrustedOrigin(request, this.config);
    const token = readCookie(request, this.config.SESSION_COOKIE_NAME);
    if (!token)
      throw new DomainError(
        "AUTHENTICATION_REQUIRED",
        "Authentication required",
        401
      );
    const identity = await this.auth.authenticate(token);
    request.authToken = token;
    request.principal = {
      externalUserId: identity.externalId,
      workspaceId: "",
      userId: identity.userId,
      sessionId: identity.sessionId,
      assurance: identity.assurance,
      isSystemAdmin: identity.isSystemAdmin
    };
    return true;
  }
}

@Injectable()
export class PendingSessionGuard implements CanActivate {
  constructor(
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject(AuthService) private readonly auth: AuthService
  ) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    requireTrustedOrigin(request, this.config);
    const token = readCookie(request, this.config.SESSION_COOKIE_NAME);
    if (!token)
      throw new DomainError(
        "AUTHENTICATION_REQUIRED",
        "Authentication required",
        401
      );
    const identity = await this.auth.authenticate(token, true);
    request.authToken = token;
    request.principal = {
      externalUserId: identity.externalId,
      workspaceId: "",
      userId: identity.userId,
      sessionId: identity.sessionId,
      assurance: identity.assurance,
      isSystemAdmin: identity.isSystemAdmin
    };
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(@Inject(SessionGuard) private readonly session: SessionGuard) {}
  async canActivate(context: ExecutionContext) {
    await this.session.canActivate(context);
    const p = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>().principal;
    if (!p.isSystemAdmin || p.assurance !== "ADMIN_MFA_VERIFIED")
      throw new DomainError(
        "ADMIN_ACCESS_DENIED",
        "Administrator access denied",
        403
      );
    return true;
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject(SessionGuard) private readonly sessionGuard: SessionGuard,
    @Inject(AuthService) private readonly auth: AuthService
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.sessionGuard.canActivate(context);
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const workspaceId = request.header("x-workspace-id");
    if (!workspaceId)
      throw new DomainError(
        "WORKSPACE_ACCESS_DENIED",
        "Workspace access denied",
        404
      );
    if (this.config.AUTH_MODE === "session")
      await this.auth.requireMembership(request.principal.userId!, workspaceId);
    request.principal.workspaceId = workspaceId;
    return true;
  }
}

export { AuthGuard as DevAuthGuard };
