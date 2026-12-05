import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Req,
  UseGuards
} from "@nestjs/common";
import { AuthService } from "./auth.service.js";
import { SessionGuard, type AuthenticatedRequest } from "./security.js";

@UseGuards(SessionGuard)
@Controller("workspaces")
export class WorkspacesController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}
  @Get() list(@Req() request: AuthenticatedRequest) {
    return this.auth.workspaces(request.principal.userId!);
  }
  @Post() create(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    const name =
      body &&
      typeof body === "object" &&
      "name" in body &&
      typeof body.name === "string"
        ? body.name
        : "";
    return this.auth.createWorkspace(request.principal.userId!, name);
  }
}
