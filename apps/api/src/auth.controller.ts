import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Req,
  Res,
  UseGuards
} from "@nestjs/common";
import type { Request, Response } from "express";
import type { AppConfig } from "@clip/config";
import { AuthService } from "./auth.service.js";
import { MfaService } from "./mfa.service.js";
import {
  PendingSessionGuard,
  requireTrustedOrigin,
  SessionGuard,
  type AuthenticatedRequest
} from "./security.js";

@Controller("auth")
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(MfaService) private readonly mfa: MfaService,
    @Inject("CONFIG") private readonly config: AppConfig
  ) {}
  private cookie(response: Response, token: string, expiresAt: Date) {
    response.cookie(this.config.SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: this.config.SESSION_COOKIE_SECURE,
      sameSite: "lax",
      path: "/",
      expires: expiresAt
    });
  }
  private clear(response: Response) {
    response.clearCookie(this.config.SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: this.config.SESSION_COOKIE_SECURE,
      sameSite: "lax",
      path: "/"
    });
  }
  @Post("register") async register(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown
  ) {
    requireTrustedOrigin(request, this.config);
    const value = await this.auth.register(
      body,
      request.ip ?? "unknown",
      request.header("user-agent")
    );
    this.cookie(response, value.token, value.expiresAt);
    return {
      user: value.user,
      workspaceId: value.workspaceId,
      expiresAt: value.expiresAt
    };
  }
  @Post("login") async login(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown
  ) {
    requireTrustedOrigin(request, this.config);
    const value = await this.auth.login(
      body,
      request.ip ?? "unknown",
      request.header("user-agent")
    );
    this.cookie(response, value.token, value.expiresAt);
    return { user: value.user, expiresAt: value.expiresAt, next: value.next };
  }
  @UseGuards(PendingSessionGuard) @Get("me") me(
    @Req() request: AuthenticatedRequest
  ) {
    return this.auth.me(
      request.principal.userId!,
      request.principal.sessionId!
    );
  }
  @UseGuards(PendingSessionGuard) @Post("email-verification/resend") resend(
    @Req() request: AuthenticatedRequest
  ) {
    return this.auth.resendVerification(
      request.principal.userId!,
      request.ip ?? "unknown"
    );
  }
  @Post("email-verification/verify") verify(
    @Req() request: Request,
    @Body() body: unknown
  ) {
    requireTrustedOrigin(request, this.config);
    const token =
      typeof body === "object" &&
      body &&
      typeof (body as Record<string, unknown>).token === "string"
        ? String((body as Record<string, unknown>).token)
        : "";
    return this.auth.verifyEmail(token, request.ip ?? "unknown");
  }
  @Post("password-reset/request") resetRequest(
    @Req() request: Request,
    @Body() body: unknown
  ) {
    requireTrustedOrigin(request, this.config);
    return this.auth.requestPasswordReset(body, request.ip ?? "unknown");
  }
  @Post("password-reset") reset(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown
  ) {
    requireTrustedOrigin(request, this.config);
    this.clear(response);
    return this.auth.resetPassword(body, request.ip ?? "unknown");
  }
  @UseGuards(PendingSessionGuard) @Post("mfa/enrollment") beginMfa(
    @Req() request: AuthenticatedRequest
  ) {
    return this.mfa.begin(request.principal.userId!, request.ip ?? "unknown");
  }
  @UseGuards(PendingSessionGuard)
  @Post("mfa/enrollment/confirm")
  async confirmMfa(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown
  ) {
    const code =
      typeof body === "object" &&
      body &&
      typeof (body as Record<string, unknown>).code === "string"
        ? String((body as Record<string, unknown>).code)
        : "";
    const value = await this.mfa.confirmEnrollment(
      request.principal.userId!,
      request.principal.sessionId!,
      code,
      request.ip ?? "unknown"
    );
    this.cookie(response, value.token, value.expiresAt);
    return { recoveryCodes: value.recoveryCodes, isAdmin: value.isAdmin };
  }
  @UseGuards(PendingSessionGuard) @Post("mfa/verify") async verifyMfa(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown
  ) {
    const b =
      typeof body === "object" && body ? (body as Record<string, unknown>) : {};
    const input = {
      ...(typeof b.code === "string" ? { code: b.code } : {}),
      ...(typeof b.recoveryCode === "string"
        ? { recoveryCode: b.recoveryCode }
        : {})
    };
    const value = await this.mfa.verify(
      request.principal.userId!,
      request.principal.sessionId!,
      input,
      request.ip ?? "unknown"
    );
    this.cookie(response, value.token, value.expiresAt);
    return { ok: true };
  }
  @UseGuards(SessionGuard) @Get("security") security(
    @Req() request: AuthenticatedRequest
  ) {
    return this.mfa.security(
      request.principal.userId!,
      request.principal.sessionId!
    );
  }
  @UseGuards(SessionGuard) @Post("security/step-up") stepUp(
    @Req() request: AuthenticatedRequest,
    @Body() body: unknown
  ) {
    const b =
      typeof body === "object" && body ? (body as Record<string, unknown>) : {};
    return this.mfa.stepUp(
      request.principal.userId!,
      request.principal.sessionId!,
      typeof b.password === "string" ? b.password : "",
      typeof b.code === "string" ? b.code : "",
      request.ip ?? "unknown"
    );
  }
  @UseGuards(SessionGuard)
  @Post("security/recovery-codes/regenerate")
  regenerate(@Req() request: AuthenticatedRequest) {
    return this.mfa.regenerateRecoveryCodes(
      request.principal.userId!,
      request.principal.sessionId!,
      request.ip ?? "unknown"
    );
  }
  @UseGuards(SessionGuard)
  @Post("security/authenticator/replacement")
  replacement(@Req() request: AuthenticatedRequest) {
    return this.mfa.startReplacement(
      request.principal.userId!,
      request.principal.sessionId!,
      request.ip ?? "unknown"
    );
  }
  @UseGuards(SessionGuard)
  @Post("security/authenticator/replacement/confirm")
  async confirmReplacement(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown
  ) {
    const code =
      typeof body === "object" &&
      body &&
      typeof (body as Record<string, unknown>).code === "string"
        ? String((body as Record<string, unknown>).code)
        : "";
    const value = await this.mfa.confirmReplacement(
      request.principal.userId!,
      request.principal.sessionId!,
      code,
      request.ip ?? "unknown"
    );
    this.cookie(response, value.token, value.expiresAt);
    return { recoveryCodes: value.recoveryCodes };
  }
  @UseGuards(SessionGuard) @Post("security/sessions/revoke") revokeSession(
    @Req() request: AuthenticatedRequest,
    @Body() body: unknown
  ) {
    const b =
      typeof body === "object" && body ? (body as Record<string, unknown>) : {};
    return this.mfa.revokeSession(
      request.principal.userId!,
      request.principal.sessionId!,
      typeof b.sessionId === "string" ? b.sessionId : "",
      false
    );
  }
  @UseGuards(SessionGuard)
  @Post("security/sessions/revoke-others")
  revokeOthers(@Req() request: AuthenticatedRequest) {
    return this.mfa.revokeSession(
      request.principal.userId!,
      request.principal.sessionId!,
      "",
      true
    );
  }
  @UseGuards(PendingSessionGuard) @Post("logout") async logout(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response
  ) {
    await this.auth.logout(request.principal.sessionId!);
    this.clear(response);
    return { ok: true };
  }
  @UseGuards(SessionGuard) @Post("logout-all") async logoutAll(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response
  ) {
    await this.auth.logoutAll(request.principal.userId!);
    this.clear(response);
    return { ok: true };
  }
}
