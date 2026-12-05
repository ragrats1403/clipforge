import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards
} from "@nestjs/common";
import { ApiHeader, ApiTags } from "@nestjs/swagger";
import { ClipEditsService } from "./clip-edits.service.js";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
import { AuthService } from "./auth.service.js";
@ApiTags("clip-edits")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller()
export class ClipEditsController {
  constructor(
    @Inject(ClipEditsService) private readonly service: ClipEditsService,
    @Inject(AuthService) private readonly auth: AuthService
  ) {}
  @Post("project-workflow-clips/:clipId/edit-revisions") create(
    @Req() r: AuthenticatedRequest,
    @Param("clipId", ParseUUIDPipe) clipId: string,
    @Body() body: unknown
  ) {
    return this.service.createRevision(r.principal, clipId, body);
  }
  @Get("project-workflow-clips/:clipId/edit-revisions") list(
    @Req() r: AuthenticatedRequest,
    @Param("clipId", ParseUUIDPipe) clipId: string
  ) {
    return this.service.list(r.principal, clipId);
  }
  @Get("clip-edit-revisions/:id") get(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.getRevision(r.principal, id);
  }
  @Post("clip-edit-revisions/:id/render") async render(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    await this.auth.requireVerified(r.principal.userId);
    return this.service.render(r.principal, id);
  }
  @Get("clip-edit-revisions/:id/download") download(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.download(r.principal, id);
  }
}
