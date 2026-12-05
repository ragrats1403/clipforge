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
import { CreateMediaUploadDto } from "./media.dto.js";
import { MediaService } from "./media.service.js";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
import { AuthService } from "./auth.service.js";

@ApiTags("media")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller("media")
export class MediaController {
  constructor(
    @Inject(MediaService) private readonly media: MediaService,
    @Inject(AuthService) private readonly auth: AuthService
  ) {}
  @Post("uploads") async create(
    @Req() request: AuthenticatedRequest,
    @Body() body: CreateMediaUploadDto
  ) {
    await this.auth.requireVerified(request.principal.userId);
    return this.media.createUpload(request.principal, body);
  }
  @Post(":assetId/finalize") finalize(
    @Req() request: AuthenticatedRequest,
    @Param("assetId", ParseUUIDPipe) assetId: string
  ) {
    return this.media.finalize(request.principal, assetId);
  }
  @Get(":assetId") get(
    @Req() request: AuthenticatedRequest,
    @Param("assetId", ParseUUIDPipe) assetId: string
  ) {
    return this.media.get(request.principal, assetId);
  }
  @Get(":assetId/source-url") sourceUrl(
    @Req() request: AuthenticatedRequest,
    @Param("assetId", ParseUUIDPipe) assetId: string
  ) {
    return this.media.sourceUrl(request.principal, assetId);
  }
  @Get(":assetId/artifacts") artifacts(
    @Req() request: AuthenticatedRequest,
    @Param("assetId", ParseUUIDPipe) assetId: string
  ) {
    return this.media.artifacts(request.principal, assetId);
  }
  @Get(":assetId/artifacts/:artifactId/download-url") artifactUrl(
    @Req() request: AuthenticatedRequest,
    @Param("assetId", ParseUUIDPipe) assetId: string,
    @Param("artifactId", ParseUUIDPipe) artifactId: string
  ) {
    return this.media.artifactUrl(request.principal, assetId, artifactId);
  }
}
