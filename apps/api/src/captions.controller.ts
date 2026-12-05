import {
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
import { CaptionsService } from "./captions.service.js";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
@ApiTags("captions")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller()
export class CaptionsController {
  constructor(
    @Inject(CaptionsService) private readonly service: CaptionsService
  ) {}
  @Post("clip-render-sets/:renderSetId/clips/:clipId/captions") create(
    @Req() r: AuthenticatedRequest,
    @Param("renderSetId", ParseUUIDPipe) renderSetId: string,
    @Param("clipId", ParseUUIDPipe) clipId: string
  ) {
    return this.service.create(r.principal, renderSetId, clipId);
  }
  @Get("clip-render-sets/:renderSetId/clips/:clipId/captions") list(
    @Req() r: AuthenticatedRequest,
    @Param("renderSetId", ParseUUIDPipe) renderSetId: string,
    @Param("clipId", ParseUUIDPipe) clipId: string
  ) {
    return this.service.list(r.principal, renderSetId, clipId);
  }
  @Get("caption-sets/:id") get(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.get(r.principal, id);
  }
  @Get("caption-sets/:id/cues") cues(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.cues(r.principal, id);
  }
  @Get("caption-sets/:id/download") download(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.download(r.principal, id);
  }
}
