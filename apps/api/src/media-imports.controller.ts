import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
import { AuthService } from "./auth.service.js";
import { MediaImportsService } from "./media-imports.service.js";
import { MediaUrlProvidersService } from "./media-url-providers.service.js";
@UseGuards(DevAuthGuard)
@Controller("projects/:projectId/media")
export class MediaImportsController {
  constructor(
    @Inject(MediaImportsService) private readonly imports: MediaImportsService,
    @Inject(MediaUrlProvidersService) private readonly providers: MediaUrlProvidersService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}
  @Post("import-url") async create(
    @Req() r: AuthenticatedRequest,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
  ) {
    await this.auth.requireVerified(r.principal.userId);
    return this.imports.create(r.principal, projectId, body);
  }
  @Post("resolve-url") async resolve(
    @Req() r: AuthenticatedRequest,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
  ) {
    await this.auth.requireVerified(r.principal.userId);
    return this.providers.resolve(r.principal, projectId, body);
  }
  @Get("imports/:importId") get(
    @Req() r: AuthenticatedRequest,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Param("importId", ParseUUIDPipe) importId: string,
  ) {
    return this.imports.get(r.principal, projectId, importId);
  }
}
