import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards
} from "@nestjs/common";
import { ApiHeader, ApiTags } from "@nestjs/swagger";
import { EnhancedCompositionsService } from "./enhanced-compositions.service.js";
import { DevAuthGuard, type AuthenticatedRequest } from "./security.js";
@ApiTags("enhanced-compositions")
@ApiHeader({ name: "x-dev-user-id", required: true })
@ApiHeader({ name: "x-workspace-id", required: true })
@UseGuards(DevAuthGuard)
@Controller()
export class EnhancedCompositionsController {
  constructor(private readonly service: EnhancedCompositionsService) {}
  @Post("rendered-clips/:clipId/enhanced-compositions") create(
    @Req() r: AuthenticatedRequest,
    @Param("clipId", ParseUUIDPipe) clipId: string,
    @Body() body: unknown
  ) {
    return this.service.create(r.principal, clipId, body);
  }
  @Get("rendered-clips/:clipId/enhanced-compositions") list(
    @Req() r: AuthenticatedRequest,
    @Param("clipId", ParseUUIDPipe) clipId: string
  ) {
    return this.service.list(r.principal, clipId);
  }
  @Get("enhanced-compositions/:id") get(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.get(r.principal, id);
  }
  @Get("enhanced-compositions/:id/download") download(
    @Req() r: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string
  ) {
    return this.service.download(r.principal, id);
  }
}
