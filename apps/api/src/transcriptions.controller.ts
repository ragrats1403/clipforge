import {
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards
} from "@nestjs/common";
import { ApiHeader, ApiTags } from "@nestjs/swagger";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
import { TranscriptionsService } from "./transcriptions.service.js";

@ApiTags("transcriptions")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller()
export class TranscriptionsController {
  constructor(private readonly service: TranscriptionsService) {}
  @Post("media/:assetId/transcriptions") create(
    @Req() req: AuthenticatedRequest,
    @Param("assetId", ParseUUIDPipe) assetId: string
  ) {
    return this.service.create(req.principal, assetId);
  }
  @Get("media/:assetId/transcriptions") list(
    @Req() req: AuthenticatedRequest,
    @Param("assetId", ParseUUIDPipe) assetId: string
  ) {
    return this.service.list(req.principal, assetId);
  }
  @Get("transcripts/:id") get(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.get(req.principal, id);
  }
  @Get("transcripts/:id/segments") segments(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("after", new DefaultValuePipe(-1), ParseIntPipe) after: number,
    @Query("limit", new DefaultValuePipe(100), ParseIntPipe) limit: number
  ) {
    return this.service.segments(req.principal, id, after, limit);
  }
  @Get("transcripts/:id/words") words(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("after", new DefaultValuePipe(-1), ParseIntPipe) after: number,
    @Query("limit", new DefaultValuePipe(100), ParseIntPipe) limit: number
  ) {
    return this.service.words(req.principal, id, after, limit);
  }
}
